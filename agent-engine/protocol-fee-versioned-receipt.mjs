import {versionedWorkerGate,assertVersionedSchemaActive} from "./protocol-fee-versioned-live-gate.mjs";
// Read-only fixture receipt adapter. No signer, dispatch or live accounting.
import {readFileSync} from "node:fs";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {reviewJournaledFeeReceipt} from "./protocol-fee-journal-recovery.mjs";
import {persistReviewedFeeOutcome} from "./protocol-fee-accounting.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const blocked={paymentAuthorized:false,broadcast:false,retryAllowed:false,accountingUpdated:false,status:"versioned_receipt_blocked"};
async function readVersionedReceipt({client,provider,jobId,owner,env={},live=false}={}){
 try{
  if(jobId!==target.jobId||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_GENERATION_WORKER_ENABLED==="true"||!live&&(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"))return blocked;
  const {rows:[db]}=await client.query("SELECT current_database() AS name");if(db?.name!==(live?"railway":"verion_coordination_test"))return blocked;
  if(live)await assertVersionedSchemaActive(client,env);
  await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows:[job]}=await client.query("SELECT id,payer_agent::text,worker_agent::text,reward_wei::text,result->>'digest' AS result_digest,status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
  const {rows:[a]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_versioned_attempts WHERE job_id=$1",[jobId]);
  const {rows:[s]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[jobId]);
  const {rows:[h]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_versioned_hashes WHERE job_id=$1",[jobId]);
  if(!job||!["pending","completed"].includes(job.status)||!a||!s||a.generation<3||a.generation!==s.generation||a.proof_digest!==s.proof_digest||a.voucher_digest!==s.voucher_digest)return blocked;
  const pkg=s.package,verifiedAt=Number(s.verified_at),preparedAt=Number(a.prepared_at);
  if(!Number.isSafeInteger(verifiedAt)||!Number.isSafeInteger(preparedAt)||preparedAt<verifiedAt||pkg.deadline-preparedAt<=35)return blocked;
  for(const now of [verifiedAt,preparedAt]){
   const r=verifyFeeOperatorPackage({pkg,owner,now});if(r.jobId!==jobId||r.proofDigest!==a.proof_digest||r.voucherDigest!==a.voucher_digest||r.deadline!==Number(s.deadline))return blocked;
  }
  if(String(a.nonce)!==String(pkg.approval.terms.nonce)||h&&(h.generation!==a.generation||h.envelope_digest!==a.envelope_digest))return blocked;
  const b=pkg.ownerReview.binding;
  const reservation={job_id:jobId,proof_digest:a.proof_digest,voucher_digest:a.voucher_digest,evidence_digest:pkg.evidenceDigest,consent:pkg.consent,fee_terms:pkg.feeTerms,owner_signature:pkg.ownerSignature,epoch:pkg.epoch,gas_wallet:b.gasWallet,policy_digest:b.policyDigest,wallet_digest:b.walletDigest,reward_wei:pkg.consent.rewardWei,fee_wei:pkg.feeTerms.feeWei,max_gas_wei:pkg.consent.maxGasWei,max_total_wei:pkg.feeTerms.maxTotalWei,reserved_at:verifiedAt,deadline:pkg.deadline};
  const observed=await reviewJournaledFeeReceipt({provider,binding:b,reservation,attempt:a,hashRecord:h,job});
  return {observed:{...observed,generation:a.generation},reservation,attempt:a,job};
 }catch{return blocked;}
}
export async function readVersionedReceiptFixture(args={}){return readVersionedReceipt({...args,live:false});}
// Caller owns the disposable transaction. Outcome is reconstructed from
// provider responses; an externally supplied outcome cannot enter here.
export async function reconcileVersionedReceiptFixture(args={}){
 const r=await readVersionedReceiptFixture(args);if(!r.observed)return r;
 const o=r.observed;if(o.receiptVerified!==true||!["protocol_fee_receipt_observed","fee_receipt_reverted"].includes(o.status))return o;
 const result=await persistReviewedFeeOutcome(args.client,{...r,generation:r.attempt.generation});
 if((await args.provider.getBlock(o.blockNumber))?.hash!==o.blockHash)throw Error("Canonical outcome changed");
 return {...result,generation:r.attempt.generation};
}

export async function reconcileLiveVersionedAccounting({pool,provider,env={}}={}){
 if(!versionedWorkerGate({pool,env,role:"payment"}))return blocked;
 let c;
 try{
  c=await pool.connect();await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
  const r=await readVersionedReceipt({client:c,provider,jobId:target.jobId,owner:env.ROUTER_TEST_OWNER,env,live:true});if(!r.observed)return r;
  const o=r.observed;if(o.receiptVerified!==true||!["protocol_fee_receipt_observed","fee_receipt_reverted"].includes(o.status))return o;
  const result=await persistReviewedFeeOutcome(c,{...r,generation:r.attempt.generation,versionedRelease:{pool,env}});
  if((await provider.getBlock(o.blockNumber))?.hash!==o.blockHash)throw Error("Canonical outcome changed");
  await c.query("COMMIT");return {...result,generation:r.attempt.generation};
 }catch{return blocked;}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
