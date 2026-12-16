import {getAddress} from "ethers";
import {auditPrivySettlement} from "./standard-privy-settlement-audit.mjs";
import {prepareRouterCandidate} from "./router-settlement.mjs";
const base={mode:"read_only",paymentAuthorized:false,broadcast:false,executionReady:false};
const addr=x=>getAddress(x).toLowerCase();
// A bounded discovery report, not a job selection or authorization.
// No mutation, reservation, signing, or creation of new work.
export async function discoverPrivyPilotJobs({pool,provider,env=process.env,audit=auditPrivySettlement,prepare=prepareRouterCandidate}){
 if(env.STANDARD_PRIVY_JOB_DISCOVERY_ENABLED!=="true"||env.ROUTER_TEST_PAYER_AGENT_ID!=="2"||env.STANDARD_PRIVY_TEST_AGENT_ID!=="2")return {...base,status:"disabled"};
 try{
 const readiness=await audit({pool,provider,env});
 if(readiness.status!=="reviewed_binding_observed"||readiness.policyRevoked||readiness.policyExpired||!readiness.verifierMatches||BigInt(readiness.caps.maxPaymentWei)<=0n)return {...base,status:"policy_not_ready",candidates:[]};
 const client=await pool.connect();
 try{
 await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 await client.query("SET LOCAL statement_timeout='5000ms'");
 const {rows}=await client.query("SELECT j.id FROM nevo_robinhood.jobs j JOIN nevo_robinhood.native_job_evidence e ON e.job_id=j.id WHERE j.payer_agent=2 AND j.worker_agent=1 AND j.status='pending' AND j.approval_signature IS NULL AND j.reward_wei>0 AND j.reward_wei<=$1 AND e.task_type='chain_snapshot' AND e.evidence->>'state'='evidence_verified' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.privy_production_consents c WHERE c.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.router_intents r WHERE r.job_id=j.id) ORDER BY j.created_at DESC,j.id LIMIT 5",[readiness.caps.maxPaymentWei]);
 const candidates=[];
 const diagnostics=[];
 const diagnostic=(row,reason)=>{if(env.STANDARD_PRIVY_JOB_DISCOVERY_DIAGNOSTIC_ENABLED==="true"&&row.id===env.STANDARD_PRIVY_TEST_JOB_ID)diagnostics.push({jobId:row.id,reason});};
 for(const row of rows){
 try{
 const head=await provider.getBlock("latest"),deadline=Math.min(head.timestamp+180,Number(readiness.policyExpiresAt));
 const c=await prepare({pool:client,provider,routerAddress:env.ROUTER_ADDRESS,routerCodeHash:env.ROUTER_CODE_HASH,vaultAddress:env.ROBINHOOD_VAULT_ADDRESS,jobId:row.id,sessionOwner:env.ROUTER_TEST_OWNER,deadline});
 const m=c.typed.message;
 if(m.payer!=="2"||m.worker!=="1"||m.epoch!==readiness.epoch||addr(c.verifier)!==addr(env.ROUTER_VERIFIER_ADDRESS)||BigInt(m.reward)>BigInt(readiness.caps.maxPaymentWei)){diagnostic(row,"scope_mismatch");continue;}
 if(!await c.contract.recipientAllowed("2",m.epoch,"1",{blockTag:c.head.number})){diagnostic(row,"recipient_not_allowed");continue;}
 if((await provider.getBlock(c.head.number))?.hash!==c.head.hash){diagnostic(row,"canonical_block_changed");continue;}
 candidates.push({jobId:row.id,payer:m.payer,worker:m.worker,rewardWei:m.reward,epoch:m.epoch,evidenceDigest:m.evidenceDigest});
 }catch(e){
 const known=new Map([["Invalid router configuration","invalid_router_configuration"],["Invalid preview window","preview_window_invalid"],["Router code mismatch","router_code_mismatch"],["Router vault mismatch","router_vault_mismatch"],["Verified unpaid job required","verified_unpaid_job_required"],["Snapshot outside job window","snapshot_outside_job_window"],["Evidence recheck failed","evidence_recheck_failed"],["Owner or policy mismatch","owner_or_policy_mismatch"],["Already settled","already_settled"],["Router candidate block changed","canonical_block_changed"]]);
 diagnostic(row,known.get(e?.message)??"candidate_review_unavailable");
 }
 }
 await client.query("COMMIT");
 return {...base,status:candidates.length?"candidates_observed":"no_eligible_candidates",candidates,examined:rows.length,...(diagnostics.length?{diagnostics}:{}),gasWalletBalanceWei:readiness.gasWalletBalanceWei};
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
 }catch{return {...base,status:"discovery_unavailable",candidates:[]};}
}
