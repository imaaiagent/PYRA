// Test-only receipt review. Historical owner consent remains verifiable
// after expiry; no signer, broadcast, retry, or production accounting path.
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {reviewJournaledFeeReceipt} from "./protocol-fee-journal-recovery.mjs";
import {readFileSync} from "node:fs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const base={paymentAuthorized:false,broadcast:false,retryAllowed:false,accountingUpdated:false};
const blocked={...base,status:"generation_receipt_blocked"};
export async function reviewGenerationReceipt({client,provider,jobId,owner}={}){
 try{
  if(jobId!==target.jobId)return blocked;
  const {rows:db}=await client.query("SELECT current_database() AS name");
  if(db.length!==1||db[0].name!=="verion_coordination_test")return blocked;
  const {rows:[job]}=await client.query("SELECT id,payer_agent::text,worker_agent::text,reward_wei::text,result->>'digest' AS result_digest,status FROM nevo_robinhood.jobs WHERE id=$1",[jobId]);
  const {rows:[a]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_attempts WHERE job_id=$1",[jobId]);
  const {rows:[stored]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_authorizations WHERE job_id=$1",[jobId]);
  const {rows:[h]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_hashes WHERE job_id=$1",[jobId]);
  if(!job||!a||!stored||job.status!=="pending"||a.generation!==2||stored.generation!==2||a.proof_digest!==stored.proof_digest||a.voucher_digest!==stored.voucher_digest||a.job_id!==jobId||stored.job_id!==jobId)return blocked;
  const pkg=stored.package,verifiedAt=Number(stored.verified_at),preparedAt=Number(a.prepared_at);
  if(!Number.isSafeInteger(verifiedAt)||!Number.isSafeInteger(preparedAt)||preparedAt<verifiedAt||pkg.deadline-preparedAt<=35)return blocked;
  const historical=verifyFeeOperatorPackage({pkg,owner,now:verifiedAt});
  const atAttempt=verifyFeeOperatorPackage({pkg,owner,now:preparedAt});
  if(historical.jobId!==jobId||historical.proofDigest!==a.proof_digest||historical.voucherDigest!==a.voucher_digest||atAttempt.proofDigest!==historical.proofDigest||atAttempt.voucherDigest!==historical.voucherDigest||String(a.nonce)!==String(pkg.approval.terms.nonce))return blocked;
  if(h&&(h.job_id!==jobId||h.envelope_digest!==a.envelope_digest))return blocked;
  const binding=pkg.ownerReview.binding;
  const reservation={job_id:jobId,proof_digest:a.proof_digest,voucher_digest:a.voucher_digest,evidence_digest:pkg.evidenceDigest,consent:pkg.consent,fee_terms:pkg.feeTerms,owner_signature:pkg.ownerSignature,epoch:pkg.epoch,gas_wallet:binding.gasWallet,policy_digest:binding.policyDigest,wallet_digest:binding.walletDigest,reward_wei:pkg.consent.rewardWei,fee_wei:pkg.feeTerms.feeWei,max_gas_wei:pkg.consent.maxGasWei,max_total_wei:pkg.feeTerms.maxTotalWei,reserved_at:verifiedAt,deadline:pkg.deadline};
  const observed=await reviewJournaledFeeReceipt({provider,binding,reservation,attempt:a,hashRecord:h,job});
  return {...observed,...base,generation:2};
 }catch{return blocked;}
}
