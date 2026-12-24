// Disposable database integration only. No signing or broadcast.
import {reviewStoredGenerationEnvelope} from "./protocol-fee-generation-authorization.mjs";
import {Transaction,getAddress} from "ethers";
const blocked={paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,status:"generation_attempt_blocked"};
export async function recordGenerationReviewAttempt({pool,env={},jobId,owner,now,verifierSignature,unsigned,observation}={}){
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
  const {rows:[db]}=await c.query("SELECT current_database() AS name");
  if(db?.name!=="verion_coordination_test")throw Error("Wrong database");
  const {rows:[prior]}=await c.query("SELECT job_id FROM nevo_robinhood.protocol_fee_generation_attempts WHERE job_id=$1",[jobId]);
  if(prior){await c.query("ROLLBACK");return {...blocked,status:"generation_attempt_requires_reconciliation"};}
  const review=await reviewStoredGenerationEnvelope({client:c,jobId,owner,now,verifierSignature,unsigned,observation});
  if(review.status!=="generation_envelope_reviewed_only"||review.paymentAuthorized!==false||review.broadcast!==false)throw Error("Review failed");
  const tx=Transaction.from(unsigned);
  await c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_attempts(job_id,generation,proof_digest,voucher_digest,envelope_digest,gas_wallet,nonce,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,2,$2,$3,$4,$5,$6,$7,$8,$9)",[jobId,review.proofDigest,review.voucherDigest,review.envelopeDigest,getAddress(observation.gasWallet).toLowerCase(),tx.nonce,review.maximumNetworkFeeWei,review.feeWei,now]);
  await c.query("COMMIT");
  return {...blocked,status:"generation_review_attempt_recorded",jobId,envelopeDigest:review.envelopeDigest};
 }catch{if(c)await c.query("ROLLBACK").catch(()=>{});return blocked;}finally{c?.release();}
}
