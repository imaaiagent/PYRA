import {getAddress} from "ethers";
import {previewNativeSettlement} from "./native-settlement-preview.mjs";
import {validateNativeApproval} from "./native-settlement-approval.mjs";
// Preparation only: no approval status transition, signed transaction, or payment intent.
export async function reserveNativeApproval({pool,provider,vault,vaultAddress,sessionOwner,approval,signature,env=process.env,preview=previewNativeSettlement,clock=()=>Math.floor(Date.now()/1000)}){
 if(env.NATIVE_SETTLEMENT_RESERVATION_ENABLED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot")throw Error("Native reservation disabled");
 if(getAddress(sessionOwner)!==getAddress(approval.owner))throw Error("Session owner mismatch");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[job]}=await c.query("SELECT id,payer_agent::text,status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[approval.jobId]);
 if(!job||job.status!=="pending"||job.payer_agent!==approval.payerAgent)throw Error("Pending payer job required");
 const checked=await preview({pool:c,provider,vault,jobId:approval.jobId,sessionOwner,env});
 const agent=await vault.agents(job.payer_agent);
 validateNativeApproval({approval,signature,preview:checked,agent,vault:vaultAddress,now:clock()});
 const {rows:[usage]}=await c.query("SELECT count(*)::int AS count,COALESCE(sum(reward_wei),0)::text AS total FROM nevo_robinhood.native_settlement_reservations r WHERE payer_agent=$1 AND usage_day=(now() AT TIME ZONE 'UTC')::date AND job_id<>$2 AND (expires_at>now() OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=r.job_id))",[job.payer_agent,job.id]);
 if(!usage||!Number.isInteger(usage.count)||usage.count>=3||BigInt(usage.total)+BigInt(approval.rewardWei)>30000000000000n)throw Error("Native reservation budget exceeded");
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.native_settlement_reservations(job_id,payer_agent,reward_wei,result_digest,approval,signature,expires_at,usage_day) VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7),(now() AT TIME ZONE 'UTC')::date) ON CONFLICT(job_id) DO UPDATE SET approval=EXCLUDED.approval,signature=EXCLUDED.signature,expires_at=EXCLUDED.expires_at,usage_day=EXCLUDED.usage_day,created_at=now() WHERE nevo_robinhood.native_settlement_reservations.expires_at<=now() AND nevo_robinhood.native_settlement_reservations.payer_agent=EXCLUDED.payer_agent AND nevo_robinhood.native_settlement_reservations.reward_wei=EXCLUDED.reward_wei AND nevo_robinhood.native_settlement_reservations.result_digest=EXCLUDED.result_digest AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=EXCLUDED.job_id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts l WHERE l.job_id=EXCLUDED.job_id)",[job.id,job.payer_agent,approval.rewardWei,approval.resultDigest,JSON.stringify(approval),signature,approval.validUntil]);
 if(rowCount!==1)throw Error("Native approval already reserved");
 await c.query("COMMIT");
 return {jobId:job.id,reserved:true,paymentAuthorized:false,paymentExecutionEnabled:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
