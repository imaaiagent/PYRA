// Atomic recovery intake for disposable integration tests only.
// The observation is synthetic input, not authenticated production evidence.
// No live retirement, activation, signer, or broadcast.
import {reviewFeeSuccessorFromJournal} from "./protocol-fee-successor-review.mjs";
const base={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false};
const blocked={...base,status:"generation_intake_blocked"};
export async function recordGenerationReviewIntake({pool,env={},pkg,owner,observation,now}={}){
 let c;
 try{
  const url=env.VERION_COORDINATION_TEST_DATABASE_URL;
  if(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||!url||pool?.options?.connectionString!==url)return blocked;
  const u=new URL(url);
  if(!["localhost","127.0.0.1"].includes(u.hostname)||u.pathname!=="/verion_coordination_test"||!Number.isSafeInteger(now)||!Number.isSafeInteger(observation?.block)||observation.block<1)return blocked;
  c=await pool.connect();
  await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows:[db]}=await c.query("SELECT current_database() AS name");
  if(db?.name!=="verion_coordination_test")throw Error("Wrong database");
  const r=await reviewFeeSuccessorFromJournal({client:c,pkg,owner,observation,now});
  if(r.status!=="fee_successor_package_reviewed_only"||r.recoveryAuthorized!==false||r.paymentAuthorized!==false)throw Error("Review failed");
  const {rows:[prior]}=await c.query("SELECT job_id FROM nevo_robinhood.protocol_fee_successor_proposals WHERE job_id=$1",[r.jobId]);
  if(prior){await c.query("ROLLBACK");return {...blocked,status:"generation_intake_already_exists"};}
  await writeVerifiedGenerationIntake(c,{r,pkg,observation,now});
  await c.query("COMMIT");
  return {...base,status:"generation_review_intake_recorded",jobId:r.jobId,generation:2,proofDigest:r.proofDigest,voucherDigest:r.voucherDigest};
 }catch{if(c)await c.query("ROLLBACK").catch(()=>{});return blocked;}finally{c?.release();}
}

// Internal primitive: caller owns common lock, fresh canonical observation,
// verified owner proof, transaction, schema/role release checks and commit.
export async function writeVerifiedGenerationIntake(c,{r,pkg,observation,now}){
 if(r?.status!=="fee_successor_package_reviewed_only"||r.recoveryAuthorized!==false||r.paymentAuthorized!==false||r.broadcast!==false||!Number.isSafeInteger(now)||now<observation.timestamp||now-observation.timestamp>15)throw Error("Unverified successor");
  await c.query("INSERT INTO nevo_robinhood.protocol_fee_successor_proposals(job_id,generation,previous_proof_digest,previous_voucher_digest,proof_digest,voucher_digest,epoch,deadline,observed_at,confirmed_timestamp,observed_block) VALUES($1,2,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[r.jobId,r.previousProofDigest,r.previousVoucherDigest,r.proofDigest,r.voucherDigest,r.epoch,r.deadline,observation.timestamp,observation.confirmedTimestamp,observation.block]);
  await c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_cutovers(job_id,generation,previous_proof_digest,successor_proof_digest,successor_voucher_digest,cutover_at) VALUES($1,2,$2,$3,$4,$5)",[r.jobId,r.previousProofDigest,r.proofDigest,r.voucherDigest,now]);
  await c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_authorizations(job_id,generation,proof_digest,voucher_digest,package,verified_at) VALUES($1,2,$2,$3,$4,$5)",[r.jobId,r.proofDigest,r.voucherDigest,pkg,now]);
}
