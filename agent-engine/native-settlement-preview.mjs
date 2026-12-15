import {getAddress,ZeroAddress} from "ethers";
import {verifyRegisteredTask} from "./capability-registry.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const MAX_REWARD=10000000000000n;
const DAILY_BUDGET=30000000000000n;
export async function previewNativeSettlement({pool,provider,vault,jobId,sessionOwner,env=process.env,verify=verifyRegisteredTask,recovering=false,renewingLocal=false,autonomousReserved=false}){
 if(!uuid(jobId)||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid job or chain");
 const owner=getAddress(sessionOwner).toLowerCase();
 if(!externalOwnerAllowed(owner,env))throw Error("Pilot owner required");
 const {rows:[j]}=await pool.query("SELECT j.id,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.task,j.result,j.status,j.created_at,n.task_type,n.result_digest,n.evidence,CASE WHEN r.expires_at>now() THEN extract(epoch FROM r.expires_at)::bigint ELSE NULL END AS consent_expiry,r.approval AS reserved_approval,COALESCE(p.status,CASE WHEN la.state='prepared' THEN 'local_prepared' ELSE la.state END) AS payment_status,EXISTS(SELECT 1 FROM nevo_robinhood.open_listings l JOIN nevo_robinhood.market_bids b ON b.listing_id=l.id AND b.worker_agent=j.worker_agent AND b.ask_wei=j.reward_wei WHERE l.matched_job=j.id AND l.status='matched' AND l.payer_agent=j.payer_agent AND l.reward_wei>=j.reward_wei) AS matched FROM nevo_robinhood.jobs j LEFT JOIN nevo_robinhood.native_job_evidence n ON n.job_id=j.id LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id LEFT JOIN nevo_robinhood.native_settlement_reservations r ON r.job_id=j.id LEFT JOIN nevo_robinhood.local_settlement_attempts la ON la.job_id=j.id WHERE j.id=$1",[jobId]);
 if(!j)throw Error("Job unavailable");
 const [payer,worker]=await Promise.all([vault.agents(j.payer_agent),vault.agents(j.worker_agent)]);
 if(getAddress(payer.owner).toLowerCase()!==owner)throw Error("Payer owner required");
 const blockers=[];
 const reward=BigInt(j.reward_wei);
 if(autonomousReserved?j.status!=="approved"||(j.payment_status&&!["signed","submitted","uncertain"].includes(j.payment_status)):recovering?j.status!=="approved"||!["signed","submitted","uncertain"].includes(j.payment_status):j.status!=="pending"||(j.payment_status&&!(renewingLocal&&j.payment_status==="local_prepared")))blockers.push("job_not_unpaid_pending");
 if(!j.matched||j.payer_agent===j.worker_agent||worker.owner===ZeroAddress||!externalOwnerAllowed(worker.owner.toLowerCase(),env))blockers.push("participants_or_market_binding");
 if(reward<=0n||reward>MAX_REWARD)blockers.push("reward_outside_pilot_limit");
 if(reward>payer.balance)blockers.push("insufficient_vault_balance");
 if(payer.operator===ZeroAddress||getAddress(payer.operator)===getAddress(payer.owner))blockers.push("dedicated_operator_required");
 if(reward>payer.maxPayment)blockers.push("onchain_max_payment");
 const head=await provider.getBlock("latest");
 if(!Number.isSafeInteger(head?.number)||!Number.isSafeInteger(head?.timestamp))throw Error("Chain head unavailable");
 const day=BigInt(Math.floor(head.timestamp/86400)),spent=BigInt(payer.day)===day?BigInt(payer.spent):0n;
 if(spent+reward>BigInt(payer.dailyLimit)||spent+reward>DAILY_BUDGET)blockers.push("daily_budget");
 const {rows:[usage]}=await pool.query("SELECT count(*)::int AS paid,COALESCE(sum(j.reward_wei),0)::text AS total FROM nevo_robinhood.payment_intents p JOIN nevo_robinhood.jobs j ON j.id=p.job_id WHERE j.payer_agent=$1 AND ($2::uuid IS NULL OR j.id<>$2::uuid) AND p.status IN ('signed','submitted','uncertain','confirmed') AND j.approved_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",[j.payer_agent,recovering||autonomousReserved?jobId:null]);
 if(!Number.isInteger(usage?.paid)||usage.paid>=3||BigInt(usage.total)+reward>DAILY_BUDGET)blockers.push("database_daily_budget");
 let confirmations=0,evidenceVerified=false;
 if(j.task?.type!=="chain_snapshot"||j.task_type!=="chain_snapshot"||j.result?.paymentAuthorized!==false||j.result_digest!==j.result?.digest||j.evidence?.state!=="evidence_verified"||j.evidence?.taskType!=="chain_snapshot"||j.evidence?.resultDigest!==j.result_digest||j.evidence?.paymentAuthorized!==false)blockers.push("native_evidence_required");
 else{
 try{const e=await verify(j.task,j.result,provider);confirmations=head.number-j.result.result.blockNumber+1;
 evidenceVerified=e.state==="evidence_verified"&&e.resultDigest===j.result_digest&&e.paymentAuthorized===false&&confirmations>=12;
 if(!evidenceVerified)blockers.push("evidence_or_confirmations");
 }catch{blockers.push("evidence_recheck_failed");}
 }
 const localPilotEnabled=env.LOCAL_SETTLEMENT_PILOT_ENABLED==="true"&&env.LOCAL_SETTLEMENT_TEST_JOB_ID===j.id&&env.ROBINHOOD_SETTLEMENT_RELEASE!=="true"&&env.NATIVE_SETTLEMENT_EXECUTION_ENABLED!=="true";
 const a=j.reserved_approval;const consentValidUntil=j.consent_expiry&&a?.owner?.toLowerCase()===owner&&a?.operator?.toLowerCase()===payer.operator.toLowerCase()&&a.jobId===j.id&&a.resultDigest===j.result_digest&&a.rewardWei===j.reward_wei?Number(j.consent_expiry):null;
 return {consentValidUntil,localPilotEnabled,localRenewalAvailable:localPilotEnabled&&j.status==="pending"&&j.payment_status==="local_prepared"&&!consentValidUntil&&blockers.every(x=>x==="job_not_unpaid_pending"),localAttemptState:j.payment_status??null,reservationEnabled:env.NATIVE_SETTLEMENT_RESERVATION_ENABLED==="true",owner:getAddress(payer.owner),operator:getAddress(payer.operator),jobId:j.id,payerAgent:j.payer_agent,workerAgent:j.worker_agent,rewardWei:j.reward_wei,resultDigest:j.result_digest??null,evidenceVerified,confirmations,checksPassed:blockers.length===0,blockers,mode:"read_only_preflight",paymentAuthorized:false,paymentExecutionEnabled:false};
}
