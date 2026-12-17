import {generationWorkerGate,assertGenerationSchemaReady} from "./protocol-fee-generation-live-scope.mjs";
import {persistReviewedFeeOutcome} from "./protocol-fee-accounting.mjs";
// Test-only receipt review. Historical owner consent remains verifiable
// after expiry; no signer, broadcast, retry, or production accounting path.
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {reviewJournaledFeeReceipt} from "./protocol-fee-journal-recovery.mjs";
import {readFileSync} from "node:fs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const base={paymentAuthorized:false,broadcast:false,retryAllowed:false,accountingUpdated:false};
const blocked={...base,status:"generation_receipt_blocked"};
async function readGenerationReceipt({client,provider,jobId,owner,live=false,env={}}={}){
 try{
  if(jobId!==target.jobId)return blocked;
  const {rows:db}=await client.query("SELECT current_database() AS name");
  if(db.length!==1||db[0].name!==(live?"railway":"verion_coordination_test"))return blocked;
  if(live)await assertGenerationSchemaReady(client,env);
  const {rows:[job]}=await client.query("SELECT id,payer_agent::text,worker_agent::text,reward_wei::text,result->>'digest' AS result_digest,status FROM nevo_robinhood.jobs WHERE id=$1",[jobId]);
  const {rows:[a]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_attempts WHERE job_id=$1",[jobId]);
  const {rows:[stored]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_authorizations WHERE job_id=$1",[jobId]);
  const {rows:[h]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_hashes WHERE job_id=$1",[jobId]);
  if(!job||!a||!stored||!(job.status==="pending"||(live&&job.status==="completed"))||a.generation!==2||stored.generation!==2||a.proof_digest!==stored.proof_digest||a.voucher_digest!==stored.voucher_digest||a.job_id!==jobId||stored.job_id!==jobId)return blocked;
  const pkg=stored.package,verifiedAt=Number(stored.verified_at),preparedAt=Number(a.prepared_at);
  if(!Number.isSafeInteger(verifiedAt)||!Number.isSafeInteger(preparedAt)||preparedAt<verifiedAt||pkg.deadline-preparedAt<=35)return blocked;
  const historical=verifyFeeOperatorPackage({pkg,owner,now:verifiedAt});
  const atAttempt=verifyFeeOperatorPackage({pkg,owner,now:preparedAt});
  if(historical.jobId!==jobId||historical.proofDigest!==a.proof_digest||historical.voucherDigest!==a.voucher_digest||atAttempt.proofDigest!==historical.proofDigest||atAttempt.voucherDigest!==historical.voucherDigest||String(a.nonce)!==String(pkg.approval.terms.nonce))return blocked;
  if(h&&(h.job_id!==jobId||h.envelope_digest!==a.envelope_digest))return blocked;
  const binding=pkg.ownerReview.binding;
  const reservation={job_id:jobId,proof_digest:a.proof_digest,voucher_digest:a.voucher_digest,evidence_digest:pkg.evidenceDigest,consent:pkg.consent,fee_terms:pkg.feeTerms,owner_signature:pkg.ownerSignature,epoch:pkg.epoch,gas_wallet:binding.gasWallet,policy_digest:binding.policyDigest,wallet_digest:binding.walletDigest,reward_wei:pkg.consent.rewardWei,fee_wei:pkg.feeTerms.feeWei,max_gas_wei:pkg.consent.maxGasWei,max_total_wei:pkg.feeTerms.maxTotalWei,reserved_at:verifiedAt,deadline:pkg.deadline};
  const observed=await reviewJournaledFeeReceipt({provider,binding,reservation,attempt:a,hashRecord:h,job});
  return {observed:{...observed,...base,generation:2},reservation,attempt:a,job};
 }catch{return blocked;}
}

export async function reviewGenerationReceipt(args={}){
 const r=await readGenerationReceipt({...args,live:false});return r.observed??r;
}
 // Internal shadow accounting, never called from a public endpoint or worker startup.
 // The caller cannot provide a pre-approved outcome: it is reconstructed from
 // the journal and checked by the existing receipt verifier.
export async function reconcileGenerationAccountingReview({pool,provider,jobId,owner,env={}}={}){
 let c;
 try{
  const url=env.VERION_COORDINATION_TEST_DATABASE_URL;
  if(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||!url||pool?.options?.connectionString!==url)return blocked;
  const u=new URL(url);
  if(!["localhost","127.0.0.1"].includes(u.hostname)||u.pathname!=="/verion_coordination_test")return blocked;
  c=await pool.connect();
  await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const o=await reviewGenerationReceipt({client:c,provider,jobId,owner});
  if(o.receiptVerified!==true||o.generation!==2||!["protocol_fee_receipt_observed","fee_receipt_reverted"].includes(o.status)){
   await c.query("ROLLBACK");return o;
  }
  const success=o.status==="protocol_fee_receipt_observed";
  const values=[jobId,o.txHash,o.proofDigest,success?"confirmed":"reverted",o.blockNumber,o.blockHash,o.actualNetworkFeeWei,success?o.amountWei:"0",success?o.eventIndex:null];
  const keys=["job_id","tx_hash","proof_digest","status","block_number","block_hash","actual_network_fee_wei","fee_wei","event_index"];
  const {rows:[old]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_outcomes WHERE job_id=$1",[jobId]);
  if(old){
   if(!keys.every((k,i)=>String(old[k])===String(values[i])))throw Error("Generation outcome drift");
  }else{
   await c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_outcomes(job_id,tx_hash,proof_digest,status,block_number,block_hash,actual_network_fee_wei,fee_wei,event_index) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",values);
  }
  if((await provider.getBlock(o.blockNumber))?.hash!==o.blockHash)throw Error("Canonical block changed");
  await c.query("COMMIT");
  return {...base,status:old?"generation_accounting_review_already_recorded":"generation_accounting_review_recorded",generation:2,jobId,txHash:o.txHash,shadowAccountingUpdated:!old,proposedJobStatus:success?"completed":"pending",proposedProtocolRevenueWei:values[7]};
 }catch{if(c)await c.query("ROLLBACK").catch(()=>{});return blocked;}finally{c?.release();}
}

// Live reconciliation is read-only on chain; only canonical receipt accounting
// writes to the database. It cannot sign, send or retry a transaction.
export async function reconcileLiveGenerationAccounting({pool,provider,env={}}={}){
 if(!generationWorkerGate({pool,env,role:"payment"}))return blocked;
 let c;
 try{
  c=await pool.connect();await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  await c.query("SELECT id FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[target.jobId]);
  const r=await readGenerationReceipt({client:c,provider,jobId:target.jobId,owner:env.ROUTER_TEST_OWNER,live:true,env});
  if(!r.observed)return r;
  const o=r.observed;
  if(o.receiptVerified!==true||!["protocol_fee_receipt_observed","fee_receipt_reverted"].includes(o.status))return o;
  const result=await persistReviewedFeeOutcome(c,{...r,generation:2});
  if((await provider.getBlock(o.blockNumber))?.hash!==o.blockHash)throw Error("Canonical outcome changed");
  await c.query("COMMIT");
  return {...result,generation:2};
 }catch{return blocked;}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
