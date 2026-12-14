import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {assertExternalResultBinding} from "./settlement-evidence.mjs";
import {getAddress,Contract,ZeroAddress} from "ethers";
import {validateSettlementCandidate} from "./settlement-policy.mjs";
import {verifyExternalSnapshot} from "./external-job-verification.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
// Emit only fixed categories. Raw RPC errors can contain sensitive payloads.
export function settlementRejectionReason(error){
 const reasons=new Map([
 ["External result binding mismatch","result_binding_mismatch"],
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
 return env.ROBINHOOD_SETTLEMENT_RELEASE==="true"&&env.SETTLEMENT_AUTO_APPROVAL_ENABLED==="true"&&env.SETTLEMENT_EXECUTION_ENABLED==="true"&&env.SETTLEMENT_POLICY_ENABLED==="true"&&env.SETTLEMENT_PAUSED==="false"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&env.NATIVE_SETTLEMENT_EXECUTION_ENABLED!=="true"&&env.LOCAL_SETTLEMENT_PILOT_ENABLED!=="true";
}
// Reserve and approve only in preview-independent, explicitly enabled pilot mode.
// Payment worker must separately revalidate consent and reservation before signing or broadcasting.
export async function approveSettlement({pool,provider,vault,jobId,env=process.env}){
 if(!autonomousApprovalEnabled(env))return false;
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[job]}=await c.query("SELECT j.*, EXISTS(SELECT 1 FROM nevo_robinhood.open_listings l JOIN nevo_robinhood.market_bids b ON b.listing_id=l.id AND b.worker_agent=j.worker_agent AND b.ask_wei=j.reward_wei WHERE l.matched_job=j.id AND l.status='matched' AND l.payer_agent=j.payer_agent AND l.reward_wei>=j.reward_wei) AS \"marketplaceMatched\" FROM nevo_robinhood.jobs j WHERE j.id=$1 AND j.status='pending' AND j.result IS NOT NULL AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations n WHERE n.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=j.id) FOR UPDATE OF j",[jobId]);
 if(!job){await c.query("ROLLBACK");return false;}
 const {rows:[s]}=await c.query("SELECT s.* FROM nevo_robinhood.settlement_policies s JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=s.agent_id WHERE s.agent_id=$1 AND lower(r.owner)=s.owner AND r.config->>'enabled'='true' FOR UPDATE OF s,r",[job.payer_agent]);
 if(!s||!externalOwnerAllowed(s.owner,env)){await c.query("ROLLBACK");return false;}
 const {rows:[p]}=await c.query("SELECT * FROM nevo_robinhood.external_job_proposals WHERE job_id=$1 FOR UPDATE",[jobId]);
 assertExternalResultBinding(job,p);
 const evidence=await verifyExternalSnapshot({provider,proposal:p,job});
 const agent=await vault.agents(job.payer_agent);
 if(getAddress(agent.owner).toLowerCase()!==s.owner||agent.operator===ZeroAddress)throw Error("Owner or operator mismatch");
 const {rows:[usage]}=await c.query("SELECT COALESCE(sum(reward_wei) FILTER (WHERE usage_day=(now() AT TIME ZONE 'UTC')::date),0)::text AS \"dailyWei\",COALESCE(sum(reward_wei) FILTER (WHERE policy_nonce=$2),0)::text AS \"totalWei\" FROM nevo_robinhood.settlement_reservations WHERE payer_agent=$1",[job.payer_agent,s.nonce]);
 const payVault=new Contract(robinhoodVaultAddress(),["function pay(uint256,uint256,uint256)"],provider);
 const gas=await payVault.pay.estimateGas(job.payer_agent,job.worker_agent,job.reward_wei,{from:agent.operator});
 const fees=await provider.getFeeData(),price=fees.maxFeePerGas??fees.gasPrice;
 if(price===null||price<=0n)throw Error("Gas unavailable");
 const cost=gas*price;
 if(await provider.getBalance(agent.operator)<cost)throw Error("Operator gas insufficient");
 validateSettlementCandidate({policy:s.policy,signature:s.signature,agent,job,evidence,proposal:p,usage,gasWei:String(cost),now:Math.floor(Date.now()/1000),authorizedAt:new Date(s.authorized_at).getTime()});
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.settlement_reservations(job_id,payer_agent,policy_nonce,reward_wei,usage_day) VALUES($1,$2,$3,$4,(now() AT TIME ZONE 'UTC')::date) ON CONFLICT(job_id) DO NOTHING",[jobId,job.payer_agent,s.nonce,job.reward_wei]);
 if(rowCount!==1)throw Error("Duplicate reservation");
 await c.query("UPDATE nevo_robinhood.jobs SET status='approved',approved_at=now() WHERE id=$1 AND status='pending'",[jobId]);
 await c.query("COMMIT");return true;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function runSettlementApprovals(args){
 if(!autonomousApprovalEnabled(args.env??process.env))return 0;
 const {rows}=await args.pool.query("SELECT j.id FROM nevo_robinhood.jobs j JOIN nevo_robinhood.settlement_policies s ON s.agent_id=j.payer_agent WHERE j.status='pending' AND j.result IS NOT NULL AND s.policy->>'enabled'='true' AND j.created_at>=s.authorized_at AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations n WHERE n.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=j.id) ORDER BY j.created_at LIMIT 5");
 let count=0;for(const j of rows){try{if(await approveSettlement({...args,jobId:j.id}))count++;}catch(e){console.warn("Settlement candidate rejected",j.id,settlementRejectionReason(e));}}return count;
}
