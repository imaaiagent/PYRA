// Test-only private review adapter. Never returns owner signatures or package.
import {keccak256} from "ethers";
import {verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {reviewProtocolFeeEnvelope} from "./protocol-fee-consent.mjs";
import {verifyFeePilotRelease} from "./protocol-fee-one-shot-pilot.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {readFileSync} from "node:fs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false};
async function readReviewedAuthorization({client,jobId,owner,now}={}){
 const blocked={...closed,status:"generation_authorization_blocked"};
 try{
  if(jobId!==target.jobId||!Number.isSafeInteger(now)||now<=0)return blocked;
  const {rows:db}=await client.query("SELECT current_database() AS name");
  if(db.length!==1||db[0].name!=="verion_coordination_test")return blocked;
  const {rows}=await client.query("SELECT a.job_id,a.generation,a.proof_digest,a.voucher_digest,a.package,a.verified_at,p.deadline,p.epoch::text,c.state,c.successor_proof_digest,c.successor_voucher_digest FROM nevo_robinhood.protocol_fee_generation_authorizations a JOIN nevo_robinhood.protocol_fee_generation_cutovers c ON c.job_id=a.job_id JOIN nevo_robinhood.protocol_fee_successor_proposals p ON p.job_id=a.job_id WHERE a.job_id=$1",[jobId]);
  if(rows.length!==1)return blocked;
  const r=rows[0],verifiedAt=Number(r.verified_at),deadline=Number(r.deadline);
  if(r.job_id!==jobId||r.generation!==2||r.state!=="blocked_pending_worker_upgrade"||r.proof_digest!==r.successor_proof_digest||r.voucher_digest!==r.successor_voucher_digest||!Number.isSafeInteger(verifiedAt)||verifiedAt>now||deadline<=now||r.package.deadline!==deadline||String(r.package.epoch)!==r.epoch)return blocked;
  // Revalidate actual signatures at both stored verification time and read time.
  const historical=verifyFeeOperatorPackage({pkg:r.package,owner,now:verifiedAt});
  const current=verifyFeeOperatorPackage({pkg:r.package,owner,now});
  if(historical.jobId!==jobId||current.proofDigest!==r.proof_digest||current.voucherDigest!==r.voucher_digest||historical.proofDigest!==current.proofDigest||historical.voucherDigest!==current.voucherDigest)return blocked;
  return {summary:{...closed,status:"generation_authorization_reviewed_only",jobId,generation:2,proofDigest:r.proof_digest,voucherDigest:r.voucher_digest,deadline,epoch:r.epoch},pkg:r.package};
 }catch{return blocked;}
}

export async function reviewStoredGenerationAuthorization(args={}){
 const result=await readReviewedAuthorization(args);
 return result.summary??result;
}
// Reuse the existing exact-envelope verifier on the selected successor only.
// Observation is a trusted internal fixture input, not a browser request.
// No raw transaction, signature, signer call or execution permission returned.
export async function reviewStoredGenerationEnvelope({client,jobId,owner,now,verifierSignature,unsigned,observation}={}){
 const blocked={...closed,executionReady:false,status:"generation_envelope_blocked"};
 try{
  const {summary,pkg}=await readReviewedAuthorization({client,jobId,owner,now});
  if(!summary||!pkg||summary.deadline-now<=35||observation?.epoch!==summary.epoch||observation?.nonce!==pkg.approval.terms.nonce)return blocked;
  const identity=verifyFeeWalletReview({binding:pkg.ownerReview.binding,legacy:pkg.ownerReview.legacy,expiresAt:pkg.ownerReview.expiresAt,signature:pkg.ownerReview.signature,now});
  if(observation.feeWalletReviewDigest!==identity.reviewDigest||observation.policyDigest!==identity.binding.policyDigest||observation.walletDigest!==identity.binding.walletDigest)return blocked;
  const review=reviewProtocolFeeEnvelope({authorization:{binding:identity.binding,consent:pkg.consent,epoch:pkg.epoch,evidenceDigest:pkg.evidenceDigest,feeTerms:pkg.feeTerms,signature:pkg.ownerSignature,now,env:{VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash}},verifierSignature,deadline:pkg.deadline,unsigned,observation});
  if(review.proofDigest!==summary.proofDigest||!verifyFeePilotRelease({approval:pkg.approval,owner,now,reviewed:{...review,voucherDigest:summary.voucherDigest,privateEnvelope:{deadline:pkg.deadline,observation,ownerGasCapWei:pkg.consent.maxGasWei,ownerTotalCapWei:pkg.feeTerms.maxTotalWei}}}))return blocked;
  return {...summary,status:"generation_envelope_reviewed_only",executionReady:false,envelopeDigest:keccak256(unsigned),maximumNetworkFeeWei:review.maximumNetworkFeeWei,maximumWalletDebitWei:review.maximumWalletDebitWei,maximumTotalWei:review.maximumTotalWei,feeWei:review.feeWei};
 }catch{return blocked;}
}
