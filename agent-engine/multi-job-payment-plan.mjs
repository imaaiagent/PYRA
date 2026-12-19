// Multi-job planning only. This module is deliberately not connected to
// browser routes, live dispatch, signing, or database writes.
import {getAddress} from "ethers";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {readCanonicalJobFeeScope} from "./protocol-fee-job-scope.mjs";
import {quoteVerionProtocolFee} from "./protocol-fee-quote.mjs";
const closed=Object.freeze({paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,collectionEnabled:false});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const deny=()=>Error("Per-job payment planning unavailable");
const addr=x=>getAddress(x).toLowerCase();
export const PAYMENT_CONFLICT_TABLES=Object.freeze([
 "confirmed_job_payments","payment_intents","local_settlement_attempts","router_intents",
 "native_settlement_reservations","settlement_reservations","external_job_proposals",
 "protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes",
 "protocol_fee_generation_authorizations","protocol_fee_generation_vouchers","protocol_fee_generation_attempts",
 "protocol_fee_generation_hashes","protocol_fee_generation_outcomes","protocol_fee_authorization_versions",
 "protocol_fee_versioned_vouchers","protocol_fee_versioned_attempts","protocol_fee_versioned_hashes","protocol_fee_versioned_outcomes",
 "privy_production_consents","privy_voucher_reservations","privy_execution_attempts",
 "privy_voucher_handoffs","privy_execution_hashes","privy_execution_receipts",
 "standard_job_consents","agent_aa_attempts","router_relay_attempts"
]);
export function classifyPlanningConflicts(observations){
 if(!Array.isArray(observations)||observations.length!==PAYMENT_CONFLICT_TABLES.length||
 PAYMENT_CONFLICT_TABLES.some(table=>observations.filter(r=>r?.table===table&&typeof r.exists==="boolean").length!==1))throw deny();
 return observations.some(r=>r.exists)?{...closed,status:"existing_payment_review_required"}:{...closed,status:"no_payment_conflict_observed"};
}
// Missing relations are uncertainty, never an empty journal.
export async function observePlanningConflicts(client,jobId){
 if(!uuid.test(jobId||""))throw deny();
 const observations=[];
 for(const table of PAYMENT_CONFLICT_TABLES){
  const {rows}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+" WHERE job_id=$1) AS present",[jobId]);
  if(rows.length!==1||typeof rows[0].present!=="boolean")throw deny();
  observations.push({table,exists:rows[0].present});
 }
 return classifyPlanningConflicts(observations);
}
export function projectJobPaymentPlan({review,scope,owner,now}={}){
 const b=scope?.binding,t=review?.terms;
 if(review?.status!=="job_fee_review_preview"||review.paymentAuthorized!==false||review.broadcast!==false||
 !b||!t||!uuid.test(b.jobId)||review.jobId!==b.jobId||t.jobId!==b.jobId||
 addr(owner)!==addr(b.owner)||addr(t.wallet)!==addr(b.gasWallet)||
 !uint(b.agentId)||!uint(scope.workerAgent)||scope.workerAgent===b.agentId||
 !uint(b.rewardWei)||!uint(b.feeWei)||!uint(t.maxGasWei)||!uint(t.maxTotalWei)||
 t.rewardWei!==b.rewardWei||t.feeWei!==b.feeWei||!hash(t.proofDigest)||!hash(t.voucherDigest)||
 !Number.isSafeInteger(now)||!Number.isSafeInteger(scope.deadline)||scope.deadline-now<=60||scope.deadline-now>300||
 t.expiresAt!==scope.deadline||t.nonce!==scope.nonce||!Number.isSafeInteger(t.nonce)||t.nonce<0)throw deny();
 const q=quoteVerionProtocolFee({rewardWei:t.rewardWei,maxNetworkFeeWei:t.maxGasWei,maxTotalWei:t.maxTotalWei,treasuryAddress:d.treasury});
 if(!q.withinOwnerCap||q.maximumTotalWei!==t.maxTotalWei||q.platformFeeWei!==t.feeWei)throw deny();
 return {...closed,status:"job_payment_plan_review_only",jobId:b.jobId,payerAgent:b.agentId,workerAgent:scope.workerAgent,rewardWei:t.rewardWei,feeWei:t.feeWei,maxGasWei:t.maxGasWei,maxTotalWei:t.maxTotalWei,nonce:t.nonce,deadline:scope.deadline,requiresFreshOwnerApproval:true,requiresIndependentVerifier:true};
}
// Detect planning collisions across jobs without assuming nonce zero or
// conflating wallets. This is not a durable reservation or a dispatch queue.
export function classifyWalletPlanningBatch(entries){
 if(!Array.isArray(entries)||entries.length<1||entries.length>100)throw deny();
 const seen=new Set(),wallets=new Map();
 for(const e of entries){
  if(!uuid.test(e?.jobId||"")||seen.has(e.jobId)||!Number.isSafeInteger(e.nonce)||e.nonce<0)throw deny();
  seen.add(e.jobId);
  const wallet=addr(e.wallet);
  wallets.set(wallet,[...(wallets.get(wallet)||[]),e]);
 }
 return entries.map(e=>({...closed,jobId:e.jobId,status:wallets.get(addr(e.wallet)).length>1?"wallet_serialization_required":"isolated_wallet_plan_only"}));
}
// Internal read-only entrypoint, not exported through HTTP and not called at
// startup. The owner is taken from a trusted session by the future caller.
// Existing historical pilot journals are intentionally NOT eligible.
export async function readMultiJobPaymentPlan({pool,provider,sessionOwner,jobId,deadline,maxGasWei,maxTotalWei}={}){
 const blocked={...closed,status:"job_payment_plan_unavailable"};
 let c;
 try{
  if(!uuid.test(jobId||"")||!uint(maxGasWei)||!uint(maxTotalWei)||!Number.isSafeInteger(deadline))return blocked;
  addr(sessionOwner);
  await verifyFeeRouteRelease(provider);
  c=await pool.connect();
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");
  const s=await readCanonicalJobFeeScope({client:c,provider,jobId,sessionOwner,deadline,maxGasWei,maxTotalWei});
  if(s.status!=="job_fee_scope_reviewed_only")return blocked;
  const conflicts=await observePlanningConflicts(c,jobId);
  if(conflicts.status!=="no_payment_conflict_observed")return {...blocked,status:conflicts.status};
  return projectJobPaymentPlan({review:s.review,scope:s.scope,owner:sessionOwner,now:s.candidate.head.timestamp});
 }catch{return blocked;}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
