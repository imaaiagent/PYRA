// Read-only cryptographic recovery proposal review. No reservation, signature
// generation, voucher issuance, execution, or migration is performed here.
import {getAddress} from "ethers";
import {readFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {classifyFeeRecovery} from "./protocol-fee-expiry-observation.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData} from "./router-settlement.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false};
const deny=()=>Error("Fee recovery proposal blocked");
const addr=x=>getAddress(x).toLowerCase();
const routeEnv={VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash,VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury};
const omitExpiry=({expiresAt,...rest})=>rest;
// The caller must supply historical records from the canonical journal and
// observation from the read-only chain/DB diagnostic. This pure function
// validates their consistency, not the provenance of caller-supplied objects.
export function reviewFeeSuccessorPackage({previous,pkg,owner,observation,now}={}){
 try{
  if(!Number.isSafeInteger(now)||classifyFeeRecovery(observation).status!=="expired_reservation_no_attempt_observed"||observation.timestamp>now||now-observation.timestamp>15||pkg.deadline-now<=190)throw deny();
  const {review:r,reservation:o}=previous;
  if(!r||!o||!Number.isSafeInteger(r.reviewedAt)||!Number.isSafeInteger(o.reservedAt)||r.reviewedAt>o.reservedAt||r.expiresAt!==o.deadline||o.deadline!==o.consent.expiresAt||o.reservedAt>=o.deadline||observation.deadline!==o.deadline||observation.proofDigest!==o.proofDigest||observation.voucherDigest!==o.voucherDigest||observation.epoch!==String(o.epoch)||observation.jobId!==o.consent.jobId)throw deny();
  const historicalIdentity=verifyFeeWalletReview({binding:r.binding,legacy:r.legacy,expiresAt:r.expiresAt,signature:r.signature,now:r.reviewedAt});
  if(historicalIdentity.reviewDigest!==r.reviewDigest||addr(historicalIdentity.binding.owner)!==addr(owner))throw deny();
  const proof=verifyProtocolFeeConsent({binding:historicalIdentity.binding,consent:o.consent,epoch:String(o.epoch),evidenceDigest:o.evidenceDigest,feeTerms:o.feeTerms,signature:o.signature,now:o.reservedAt,env:routeEnv});
  const typed=routerTypedData({routerAddress:d.router,job:{id:o.consent.jobId,payer_agent:o.consent.payer,worker_agent:o.consent.worker,reward_wei:o.consent.rewardWei,result_digest:o.evidenceDigest.slice(2)},epoch:String(o.epoch),deadline:o.deadline});
  if(proof.proofDigest!==o.proofDigest||typed.digest!==o.voucherDigest)throw deny();
  const next=verifyFeeOperatorPackage({pkg,owner,now});
  const identity=verifyFeeWalletReview({binding:pkg.ownerReview.binding,legacy:pkg.ownerReview.legacy,expiresAt:pkg.ownerReview.expiresAt,signature:pkg.ownerReview.signature,now});
  if(next.jobId!==o.consent.jobId||pkg.evidenceDigest!==o.evidenceDigest||BigInt(pkg.epoch)<BigInt(o.epoch)||next.deadline<=o.deadline||next.proofDigest===next.voucherDigest||[o.proofDigest,o.voucherDigest].some(x=>x===next.proofDigest||x===next.voucherDigest)||identity.reviewDigest===r.reviewDigest||!isDeepStrictEqual(identity.binding,historicalIdentity.binding)||!isDeepStrictEqual(pkg.ownerReview.legacy,r.legacy)||!isDeepStrictEqual(omitExpiry(pkg.consent),omitExpiry(o.consent))||!isDeepStrictEqual(pkg.feeTerms,o.feeTerms))throw deny();
  return {...closed,status:"fee_successor_package_reviewed_only",jobId:next.jobId,previousProofDigest:o.proofDigest,previousVoucherDigest:o.voucherDigest,proofDigest:next.proofDigest,voucherDigest:next.voucherDigest,deadline:next.deadline,epoch:pkg.epoch};
 }catch{return {...closed,status:"fee_successor_package_blocked"};}
}

// Private journal adapter: use a client already inside the caller's read-only
// repeatable-read snapshot. No historical signatures are returned.
export async function reviewFeeSuccessorFromJournal({client,pkg,owner,observation,now}={}){
 try{
  if(classifyFeeRecovery(observation).status!=="expired_reservation_no_attempt_observed"||observation.jobId!==target.jobId)throw deny();
  const {rows:reviews}=await client.query("SELECT job_id,agent_id::text,binding,legacy_identity,review_digest,owner_signature,reviewed_at,expires_at FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE job_id=$1",[target.jobId]);
  const {rows:reservations}=await client.query("SELECT job_id,consent,fee_terms,epoch::text,evidence_digest,deadline,owner_signature,reserved_at,proof_digest,voucher_digest,gas_wallet,policy_digest,wallet_digest,reward_wei::text,fee_wei::text,max_gas_wei::text,max_total_wei::text FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[target.jobId]);
  const {rows:jobs}=await client.query("SELECT id,payer_agent::text,worker_agent::text,reward_wei::text,status,approval_signature IS NOT NULL AS approved,result->>'digest' AS result_digest FROM nevo_robinhood.jobs WHERE id=$1",[target.jobId]);
  const {rows:evidence}=await client.query("SELECT result_digest,evidence->>'state' AS state,evidence->'paymentAuthorized' AS authorized FROM nevo_robinhood.native_job_evidence WHERE job_id=$1",[target.jobId]);
  if(reviews.length!==1||reservations.length!==1||jobs.length!==1||evidence.length!==1)throw deny();
  const r=reviews[0],o=reservations[0],j=jobs[0],e=evidence[0];
  if(r.job_id!==target.jobId||o.job_id!==target.jobId||j.id!==target.jobId||r.agent_id!==target.payerAgent||j.payer_agent!==target.payerAgent||j.worker_agent!==target.workerAgent||j.reward_wei!==target.rewardWei||j.status!=="pending"||j.approved!==false||j.result_digest!==target.evidenceDigest.slice(2)||e.result_digest!==j.result_digest||e.state!=="evidence_verified"||e.authorized!==false||o.evidence_digest!==target.evidenceDigest||o.reward_wei!==j.reward_wei||o.fee_wei!==target.feeWei||o.max_gas_wei!==pkg.consent.maxGasWei||o.max_total_wei!==pkg.feeTerms.maxTotalWei||o.policy_digest!==r.binding.policyDigest||o.wallet_digest!==r.binding.walletDigest||addr(o.gas_wallet)!==addr(r.binding.gasWallet)||addr(o.gas_wallet)!==addr(target.feeWalletAddress))throw deny();
  return reviewFeeSuccessorPackage({pkg,owner,observation,now,previous:{
   review:{binding:r.binding,legacy:r.legacy_identity,reviewDigest:r.review_digest,signature:r.owner_signature,reviewedAt:Number(r.reviewed_at),expiresAt:Number(r.expires_at)},
   reservation:{consent:o.consent,feeTerms:o.fee_terms,epoch:o.epoch,evidenceDigest:o.evidence_digest,deadline:Number(o.deadline),signature:o.owner_signature,reservedAt:Number(o.reserved_at),proofDigest:o.proof_digest,voucherDigest:o.voucher_digest}
  }});
 }catch{return {...closed,status:"fee_successor_package_blocked"};}
}
