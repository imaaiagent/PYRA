// Versioned owner authorization review and fixture-only append. The
// production adapter must obtain its own canonical evidence; never accept
// browser-supplied observation objects or activate this fixture in Railway.
import {isDeepStrictEqual} from "node:util";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {assertGenerationNoExecution} from "./protocol-fee-generation-live-scope.mjs";
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false};
const deny=()=>Error("Versioned authorization review blocked");
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const omitExpiry=({expiresAt,...rest})=>rest;
export function verifyVersionedAuthorization({prior,pkg,owner,observation,now}={}){
 try{
  const o=observation;
  if(!prior||!Number.isSafeInteger(prior.generation)||prior.generation<2||!Number.isSafeInteger(now)||!Number.isSafeInteger(o?.timestamp)||now<o.timestamp||now-o.timestamp>15||o.canonical!==true||o.confirmations!==12||!Number.isSafeInteger(o.confirmedTimestamp)||o.confirmedTimestamp>o.timestamp||o.confirmedTimestamp<=Number(prior.deadline)||!Number.isSafeInteger(o.block)||o.block<12||o.confirmedBlock!==o.block-11||!hash(o.blockHash)||!hash(o.confirmedBlockHash)||o.settled!==false||o.confirmedSettled!==false||o.nonceLatest!==0||o.noncePending!==0||o.confirmedNonce!==0||o.noExecution!==true||o.jobStatus!=="pending"||o.approvalPresent!==false||o.previousProofDigest!==prior.proof_digest||o.previousVoucherDigest!==prior.voucher_digest||o.jobId!==prior.job_id)throw deny();
  const old=verifyFeeOperatorPackage({pkg:prior.package,owner,now:Number(prior.verified_at)}),next=verifyFeeOperatorPackage({pkg,owner,now});
  if(old.jobId!==prior.job_id||old.proofDigest!==prior.proof_digest||old.voucherDigest!==prior.voucher_digest||old.deadline!==Number(prior.deadline)||prior.package.epoch!==String(prior.epoch)||next.jobId!==old.jobId||next.deadline<=old.deadline||next.deadline-now<=190||BigInt(pkg.epoch)<BigInt(prior.epoch)||next.proofDigest===next.voucherDigest||[old.proofDigest,old.voucherDigest].some(x=>x===next.proofDigest||x===next.voucherDigest)||pkg.evidenceDigest!==prior.package.evidenceDigest||!isDeepStrictEqual(omitExpiry(pkg.consent),omitExpiry(prior.package.consent))||!isDeepStrictEqual(pkg.feeTerms,prior.package.feeTerms)||!isDeepStrictEqual(pkg.ownerReview.binding,prior.package.ownerReview.binding)||!isDeepStrictEqual(pkg.ownerReview.legacy,prior.package.ownerReview.legacy))throw deny();
  return {...closed,status:"versioned_authorization_reviewed_only",jobId:old.jobId,generation:prior.generation+1,previousProofDigest:old.proofDigest,previousVoucherDigest:old.voucherDigest,proofDigest:next.proofDigest,voucherDigest:next.voucherDigest,deadline:next.deadline,epoch:pkg.epoch};
 }catch{return {...closed,status:"versioned_authorization_review_blocked"};}
}
// Caller holds a disposable DB transaction; this function uses the actual
// current-version view, locks writers, verifies signatures and appends once.
// No production wiring, no voucher/signing/dispatch path.
export async function appendVersionedAuthorizationFixture({client,env={},pkg,owner,observation,now,expectedGeneration}={}){
 if(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_GENERATION_WORKER_ENABLED==="true"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED==="true"||observation?.fixture!==true)throw deny();
 const {rows:[db]}=await client.query("SELECT current_database() AS name");
 if(db?.name!=="verion_coordination_test")throw deny();
 await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 return appendVerifiedVersionedAuthorization({client,pkg,owner,observation,now,expectedGeneration,fixture:true});
}
 // The private writer is shared by the fixture and authenticated server.
 // Actual production input must originate in the canonical server review.
export async function appendVerifiedVersionedAuthorization({client,pkg,owner,observation,now,expectedGeneration,fixture=false,env={}}){
 const {rows:[db]}=await client.query("SELECT current_database() AS name");
 if(fixture?db?.name!=="verion_coordination_test":db?.name!=="railway"||env.VERION_VERSIONED_AUTHORIZATION_ENABLED!=="true"||env.VERION_VERSIONED_AUTHORIZATION_RELEASE!=="versioned-owner-intake-v1"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false")throw deny();
 if(!fixture){const {assertVersionedSchemaActive}=await import("./protocol-fee-versioned-live-gate.mjs");await assertVersionedSchemaActive(client,env);}
 await assertGenerationNoExecution(client);
 const {rows:[attempt]}=await client.query("SELECT job_id FROM nevo_robinhood.protocol_fee_versioned_attempts WHERE job_id=$1",[observation.jobId]);
 if(attempt)throw deny();
 const {rows:[prior]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[observation.jobId]);
 if(prior?.generation!==expectedGeneration)throw deny();
 const r=verifyVersionedAuthorization({prior,pkg,owner,observation,now});
 if(r.status!=="versioned_authorization_reviewed_only")throw deny();
 await client.query("INSERT INTO nevo_robinhood.protocol_fee_authorization_versions(job_id,generation,previous_proof_digest,previous_voucher_digest,proof_digest,voucher_digest,epoch,deadline,verified_at,observed_at,confirmed_timestamp,observed_block,observed_block_hash,confirmed_block_hash,package) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)",[r.jobId,r.generation,r.previousProofDigest,r.previousVoucherDigest,r.proofDigest,r.voucherDigest,r.epoch,r.deadline,now,observation.timestamp,observation.confirmedTimestamp,observation.block,observation.blockHash,observation.confirmedBlockHash,pkg]);
 return {...r,status:fixture?"versioned_authorization_fixture_recorded":"fee_recovery_authorization_recorded"};
}
