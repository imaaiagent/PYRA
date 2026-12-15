import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {assertExternalResultBinding} from "./settlement-evidence.mjs";
import {previewNativeAutonomous} from "./native-autonomous-preview.mjs";
import {nativeAutonomousTarget,validateNativeAutonomousExecution} from "./native-autonomous-execution.mjs";
import {getAddress,Contract,ZeroAddress,verifyMessage} from "ethers";
import {validateSettlementCandidate,settlementPolicyMessage} from "./settlement-policy.mjs";
import {settlementExecutionEnabled} from "./settlement-execution.mjs";
import {verifyExternalSnapshot} from "./external-job-verification.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
// Emit only fixed categories. Raw RPC errors can contain sensitive payloads.
export function settlementRejectionReason(error){
 const reasons=new Map([
 ["External result binding mismatch","result_binding_mismatch"],
 ["Native snapshot binding mismatch","native_snapshot_binding_mismatch"],
 ["Ineligible proposal","ineligible_proposal"],
 ["Proposal digest mismatch","proposal_digest_mismatch"],
 ["Insufficient confirmations","insufficient_confirmations"],
 ["Canonical block mismatch","canonical_block_mismatch"],
 ["Snapshot outside job window","snapshot_outside_job_window"],
 ["Owner or operator mismatch","owner_operator_mismatch"],
 ["Gas unavailable","gas_unavailable"],
 ["Operator gas insufficient","operator_gas_insufficient"],
 ["Settlement disabled or expired","consent_disabled_or_expired"],
 ["Invalid payer consent","invalid_payer_consent"],
 ["Ineligible job","ineligible_job"],
 ["Verified evidence required","verified_evidence_required"],
 ["Settlement budget exceeded","budget_exceeded"],
 ["Duplicate reservation","duplicate_reservation"],
 ["Wrong chain","wrong_chain"]
 ]);
 if(reasons.has(error?.message))return reasons.get(error.message);
 if(error?.code==="CALL_EXCEPTION")return "contract_call_reverted";
 if(["TIMEOUT","NETWORK_ERROR","SERVER_ERROR"].includes(error?.code))return "rpc_unavailable";
 return "unknown";
}
// Auto-approval alone must not reserve jobs when payment execution is not released.
export function autonomousApprovalEnabled(env={}){
 return settlementExecutionEnabled(env)&&env.SETTLEMENT_AUTO_APPROVAL_ENABLED==="true";
}
// Dry run is a separate, explicit read-only mode, never an execution release.
export function settlementDryRunEnabled(env={}){
 return env.SETTLEMENT_DRY_RUN_ENABLED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&env.ROBINHOOD_SETTLEMENT_RELEASE!=="true"&&env.SETTLEMENT_EXECUTION_ENABLED!=="true"&&env.NATIVE_SETTLEMENT_EXECUTION_ENABLED!=="true"&&env.PAYMENT_EXECUTION_ENABLED!=="true"&&env.SETTLEMENT_AUTO_APPROVAL_ENABLED!=="true";
}
// Reserve and approve only in preview-independent, explicitly enabled pilot mode.
// Payment worker must separately revalidate consent and reservation before signing or broadcasting.
export async function approveSettlement({pool,provider,vault,jobId,env=process.env,paymentContract}){
 if(!autonomousApprovalEnabled(env))return false;
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const candidate=await checkSettlementCandidate({c,provider,vault,jobId,env,lock:true,paymentContract});
 if(!candidate){await c.query("ROLLBACK");return false;}
 const {job,s}=candidate;
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.settlement_reservations(job_id,payer_agent,policy_nonce,reward_wei,usage_day) VALUES($1,$2,$3,$4,(now() AT TIME ZONE 'UTC')::date) ON CONFLICT(job_id) DO NOTHING",[jobId,job.payer_agent,s.nonce,job.reward_wei]);
 if(rowCount!==1)throw Error("Duplicate reservation");
 const changed=await c.query("UPDATE nevo_robinhood.jobs SET status='approved',approved_at=now() WHERE id=$1 AND status='pending'",[jobId]);
 if(changed.rowCount!==1)throw Error("Ineligible job");
 await c.query("COMMIT");return true;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function runSettlementApprovals(args){
 const env=args.env??process.env;
 if(!autonomousApprovalEnabled(env))return 0;
 if(env.NATIVE_AUTONOMOUS_EXECUTION_ENABLED==="true"&&!nativeAutonomousTarget(env,env.NATIVE_AUTONOMOUS_TEST_JOB_ID,env.NATIVE_AUTONOMOUS_PAYER_AGENT_ID))return 0;
 const {rows}=await args.pool.query("SELECT j.id FROM nevo_robinhood.jobs j JOIN nevo_robinhood.settlement_policies s ON s.agent_id=j.payer_agent WHERE j.status='pending' AND j.result IS NOT NULL AND s.policy->>'enabled'='true' AND j.created_at>=s.authorized_at AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations n WHERE n.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=j.id) AND ($1::uuid IS NULL OR j.id=$1) ORDER BY j.created_at LIMIT 5",[env.NATIVE_AUTONOMOUS_EXECUTION_ENABLED==="true"?env.NATIVE_AUTONOMOUS_TEST_JOB_ID:null]);
 let count=0;for(const j of rows){try{if(await approveSettlement({...args,jobId:j.id}))count++;}catch(e){console.warn("Settlement candidate rejected",j.id,settlementRejectionReason(e));}}return count;
}

async function checkSettlementCandidate({c,provider,vault,jobId,env,lock,expectedOperator,paymentContract}){
 const {rows:[job]}=await c.query("SELECT j.*, EXISTS(SELECT 1 FROM nevo_robinhood.open_listings l JOIN nevo_robinhood.market_bids b ON b.listing_id=l.id AND b.worker_agent=j.worker_agent AND b.ask_wei=j.reward_wei WHERE l.matched_job=j.id AND l.status='matched' AND l.payer_agent=j.payer_agent AND l.reward_wei>=j.reward_wei) AS \"marketplaceMatched\" FROM nevo_robinhood.jobs j WHERE j.id=$1 AND j.status='pending' AND j.result IS NOT NULL AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations n WHERE n.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=j.id)"+(lock?" FOR UPDATE OF j":""),[jobId]);
 if(!job)return null;
 const {rows:[s]}=await c.query("SELECT s.* FROM nevo_robinhood.settlement_policies s JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=s.agent_id WHERE s.agent_id=$1 AND lower(r.owner)=s.owner AND r.config->>'enabled'='true'"+(lock?" FOR UPDATE OF s,r":""),[job.payer_agent]);
 if(!s||!externalOwnerAllowed(s.owner,env))return null;
 const {rows:[p]}=await c.query("SELECT * FROM nevo_robinhood.external_job_proposals WHERE job_id=$1"+(lock?" FOR UPDATE":""),[jobId]);
 if(env.NATIVE_AUTONOMOUS_EXECUTION_ENABLED==="true"){
  if(p||!lock||!nativeAutonomousTarget(env,job.id,String(job.payer_agent)))throw Error("Ineligible job");
  const a=await vault.agents(job.payer_agent);
  await validateNativeAutonomousExecution({c,provider,vault,job,s,agent:a,operator:a.operator,env,paymentContract});
  return {job,s};
 }
 assertExternalResultBinding(job,p);
 const evidence=await verifyExternalSnapshot({provider,proposal:p,job});
 const agent=await vault.agents(job.payer_agent);
 if(getAddress(agent.owner).toLowerCase()!==s.owner||agent.operator===ZeroAddress)throw Error("Owner or operator mismatch");
 const {rows:[usage]}=await c.query("SELECT COALESCE(sum(reward_wei) FILTER (WHERE usage_day=(now() AT TIME ZONE 'UTC')::date),0)::text AS \"dailyWei\",COALESCE(sum(reward_wei) FILTER (WHERE policy_nonce=$2),0)::text AS \"totalWei\" FROM nevo_robinhood.settlement_reservations WHERE payer_agent=$1",[job.payer_agent,s.nonce]);
 if(expectedOperator&&getAddress(expectedOperator)!==getAddress(agent.operator))throw Error("Owner or operator mismatch");
 const payVault=paymentContract??new Contract(robinhoodVaultAddress(),["function pay(uint256,uint256,uint256)"],provider);
 const gas=await payVault.pay.estimateGas(job.payer_agent,job.worker_agent,job.reward_wei,{from:agent.operator});
 const fees=await provider.getFeeData(),price=fees.maxFeePerGas??fees.gasPrice;
 if(typeof price!=="bigint"||price<=0n)throw Error("Gas unavailable");
 const cost=gas*price;
 if(await provider.getBalance(agent.operator)<cost)throw Error("Operator gas insufficient");
 validateSettlementCandidate({policy:s.policy,signature:s.signature,agent,job,evidence,proposal:p,usage,gasWei:String(cost),now:Math.floor(Date.now()/1000),authorizedAt:new Date(s.authorized_at).getTime()});
 if(!lock)await payVault.pay.staticCall(job.payer_agent,job.worker_agent,job.reward_wei,{from:agent.operator});
 return {job,s};
}

// Only public operator addresses enter this function. Every DB query runs in a read-only transaction.
// Match the staging nonce allocator without signing, reserving or broadcasting.
export async function previewPilotNonce({c,provider,operator}){
 const {rows:[last]}=await c.query("SELECT max(nonce) AS nonce FROM (SELECT nonce FROM nevo_robinhood.payment_intents WHERE chain_id=4663 AND operator_address=$1 UNION ALL SELECT nonce FROM nevo_robinhood.local_settlement_attempts WHERE operator_address=$1 AND state IN ('confirmed','failed')) AS used_nonces",[getAddress(operator).toLowerCase()]);
 const latest=await provider.getTransactionCount(operator,"latest"),pending=await provider.getTransactionCount(operator,"pending");
 if(!last||last.nonce===undefined||!Number.isSafeInteger(latest)||!Number.isSafeInteger(pending)||latest<0||pending<0)return {status:"native_pilot_nonce_unavailable"};
 const used=last.nonce===null?-1:Number(last.nonce);
 if(!Number.isSafeInteger(used)||used< -1||latest!==pending||Math.max(pending,used+1)!==latest)return {status:"native_pilot_nonce_unresolved",latest,pending};
 return {status:"native_pilot_nonce_ready",latest,pending};
}
export async function previewAutonomousSettlement({pool,provider,vault,operatorAddresses,env=process.env,paymentContract}){
 if(!settlementDryRunEnabled(env))return {status:"disabled",agents:[]};
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const agents=[];
 const target=env.NATIVE_AUTONOMOUS_TEST_JOB_ID;
 const targeted=target!==undefined||env.NATIVE_AUTONOMOUS_PAYER_AGENT_ID!==undefined;
 if(targeted&&(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(target||"")||!/^[1-9][0-9]{0,77}$/.test(env.NATIVE_AUTONOMOUS_PAYER_AGENT_ID||"")||env.NATIVE_AUTONOMOUS_PREVIEW_ENABLED!=="true"))return {status:"invalid_pilot_target",agents:[],paymentAuthorized:false,paymentExecuted:false};
 if(targeted&&!operatorAddresses.has(env.NATIVE_AUTONOMOUS_PAYER_AGENT_ID))return {status:"pilot_signer_unavailable",agents:[],paymentAuthorized:false,paymentExecuted:false};
 for(const [agentId,address] of operatorAddresses){
  if(targeted&&agentId!==env.NATIVE_AUTONOMOUS_PAYER_AGENT_ID)continue;
  const c=await pool.connect();
  let outcome={agentId,status:"unavailable"};
  try{
   await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   const {rows:[s]}=await c.query("SELECT s.*,r.config->>'enabled' AS runtime_enabled FROM nevo_robinhood.settlement_policies s JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=s.agent_id AND lower(r.owner)=s.owner WHERE s.agent_id=$1",[agentId]);
   if(!s){outcome.status="no_policy";continue;}
   const a=await vault.agents(agentId),p=s.policy,now=Math.floor(Date.now()/1000);
   if(s.runtime_enabled!=="true"){outcome.status="runtime_disabled";continue;}
   if(!p?.enabled||p.validUntil<=now){outcome.status="consent_disabled_or_expired";continue;}
   if(!externalOwnerAllowed(s.owner,env)){outcome.status="payer_not_in_worker_pilot";continue;}
   if(getAddress(a.owner).toLowerCase()!==s.owner){outcome.status="stored_owner_mismatch";continue;}
   if(getAddress(a.operator)!==getAddress(address)){outcome.status="operator_binding_mismatch";continue;}
   if(getAddress(p.operator)!==getAddress(address)){outcome.status="consent_operator_mismatch";continue;}
   if(getAddress(a.owner)===getAddress(address)){outcome.status="owner_operator_not_separate";continue;}
   try{if(getAddress(verifyMessage(settlementPolicyMessage(p),s.signature))!==getAddress(a.owner)){outcome.status="consent_signature_mismatch";continue;}}catch{outcome.status="consent_signature_invalid";continue;}
   if(p.agentId!==agentId){outcome.status="consent_agent_mismatch";continue;}
   if(String(p.nonce)!==String(s.nonce)){outcome.status="consent_nonce_mismatch";continue;}
   if(BigInt(p.maxPaymentWei)>BigInt(a.maxPayment)||BigInt(p.dailyBudgetWei)>BigInt(a.dailyLimit)){outcome.status="vault_limit_mismatch";continue;}
   if(await provider.getBalance(address)<=0n){outcome.status="operator_gas_insufficient";continue;}
   const {rows:[job]}=targeted?{rows:[]}:await c.query("SELECT j.id FROM nevo_robinhood.jobs j WHERE j.payer_agent=$1 AND j.status='pending' AND j.result IS NOT NULL AND j.created_at >= $2 AND j.task->>'type'='chain_snapshot' AND EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals p WHERE p.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations n WHERE n.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents i WHERE i.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations r WHERE r.job_id=j.id) ORDER BY j.created_at LIMIT 1",[agentId,s.authorized_at]);
   if(!job){
    // Native simulation is independently gated and never authorizes settlement.
    const {rows:[native]}=await c.query("SELECT n.job_id,j.created_at,j.result,n.checked_at,j.worker_agent::text AS worker_agent,j.reward_wei::text AS reward_wei FROM nevo_robinhood.jobs j JOIN nevo_robinhood.native_job_evidence n ON n.job_id=j.id WHERE j.payer_agent=$1 AND j.status='pending' AND j.result IS NOT NULL AND j.created_at >= $2 AND j.task->>'type'='chain_snapshot' AND n.task_type='chain_snapshot' AND n.result_digest=j.result->>'digest' AND j.result->>'paymentAuthorized'='false' AND n.evidence->>'state'='evidence_verified' AND n.evidence->>'taskType'=n.task_type AND n.evidence->>'resultDigest'=n.result_digest AND n.evidence->>'paymentAuthorized'='false' AND EXISTS(SELECT 1 FROM nevo_robinhood.open_listings l JOIN nevo_robinhood.market_bids b ON b.listing_id=l.id AND b.worker_agent=j.worker_agent AND b.ask_wei=j.reward_wei WHERE l.matched_job=j.id AND l.status='matched' AND l.payer_agent=j.payer_agent AND l.reward_wei>=j.reward_wei) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals p WHERE p.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations n WHERE n.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents i WHERE i.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations r WHERE r.job_id=j.id) AND ($3::uuid IS NULL OR j.id=$3::uuid) ORDER BY j.created_at LIMIT 1",[agentId,s.authorized_at,targeted?target:null]);
    if(!native){outcome.status=targeted?"native_pilot_target_unavailable":"no_candidate";continue;}
    if(targeted&&native.job_id!==target){outcome.status="native_pilot_target_mismatch";continue;}
    if(env.NATIVE_AUTONOMOUS_PREVIEW_ENABLED!=="true"){outcome.status="native_marketplace_evidence_external_proposal_required";continue;}
    Object.assign(outcome,await previewNativeAutonomous({c,provider,vault,native,s,agent:a,agentId,operator:address,env,paymentContract}));
    if(targeted&&outcome.status==="native_simulation_passed"){
     Object.assign(outcome,{jobId:native.job_id,workerAgent:native.worker_agent,rewardWei:native.reward_wei,maxGasWei:String(p.maxGasWei),consentValidUntil:p.validUntil});
     const nonce=await previewPilotNonce({c,provider,operator:address});
     outcome.nonce=nonce;
     if(nonce.status!=="native_pilot_nonce_ready")outcome.status=nonce.status;
    }
    continue;
   }
   const candidate=await checkSettlementCandidate({c,provider,vault,jobId:job.id,env,lock:false,expectedOperator:address,paymentContract});
   outcome.status=candidate?"eligible":"candidate_unavailable";
  }catch(e){outcome.status=settlementRejectionReason(e);}
  finally{try{await c.query("ROLLBACK");}finally{c.release();agents.push(outcome);}}
 }
 return {status:"checked",agents,paymentAuthorized:false,paymentExecuted:false};
}
