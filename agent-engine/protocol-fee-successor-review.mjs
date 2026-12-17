// Read-only cryptographic recovery proposal review. No reservation, signature
// generation, voucher issuance, execution, or migration is performed here.
import {getAddress} from "ethers";
import {isDeepStrictEqual} from "node:util";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {classifyFeeRecovery} from "./protocol-fee-expiry-observation.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData} from "./router-settlement.mjs";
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
