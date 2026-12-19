import {assertVersionedSchemaActive,assertVersionedNoAttempt} from "./protocol-fee-versioned-live-gate.mjs";
import {verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {isDeepStrictEqual} from "node:util";
// Shared private read model, not an authorization or execution entrypoint.
// Checks the frozen versioned journal, verifies expired owner signatures,
// and independently observes a canonical zero-nonce, unsettled job.
import {readFileSync} from "node:fs";
import {Contract,id,getAddress} from "ethers";
import {inspectVersionedFrozenSchema} from "./protocol-fee-versioned-schema.mjs";
import {assertGenerationNoExecution,assertGenerationSchemaReady} from "./protocol-fee-generation-live-scope.mjs";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const deny=()=>Error("Versioned scope not ready");
export async function readVersionedJournalMetadata(client,jobId){
 if(jobId!==t.jobId)throw deny();
 const schema=await inspectVersionedFrozenSchema(client);
 if(schema.status==="versioned_schema_absent")return {schemaStatus:schema.status,generation:null};
 // Frozen schema must be empty; if any write occurred after activation,
 // this observer cannot present the result as ready for renewal.
 if(schema.status!=="versioned_schema_frozen")return {schemaStatus:schema.status,generation:null};
 const {rows}=await client.query("SELECT generation,deadline,epoch::text FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[jobId]);
 if(rows.length!==1||rows[0].generation!==2||!Number.isSafeInteger(Number(rows[0].deadline)))throw deny();
 return {schemaStatus:schema.status,generation:rows[0].generation,deadline:Number(rows[0].deadline)};
}
export async function readExpiredVersionedScope({client,provider,env,owner,head}={}){
 await assertGenerationSchemaReady(client,env);
 await assertGenerationNoExecution(client);
 const meta=await readVersionedJournalMetadata(client,t.jobId);
 if(meta.schemaStatus!=="versioned_schema_frozen"||meta.generation!==2)throw deny();
 const {rows:[prior]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[t.jobId]);
 const {rows:[job]}=await client.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId]);
 if(prior?.generation!==2||job?.status!=="pending"||job.approval_signature!==null||getAddress(owner)!==getAddress(env.ROUTER_TEST_OWNER))throw deny();
 const checked=verifyFeeOperatorPackage({pkg:prior.package,owner,now:Number(prior.verified_at)});
 if(checked.jobId!==t.jobId||checked.proofDigest!==prior.proof_digest||checked.voucherDigest!==prior.voucher_digest||checked.deadline!==meta.deadline||prior.package.epoch!==String(prior.epoch))throw deny();
 if(!head?.hash||!Number.isSafeInteger(head.number)||head.number<12||!Number.isSafeInteger(head.timestamp))throw deny();
 const confirmed=await provider.getBlock(head.number-11),router=new Contract(d.router,ROUTER_ABI,provider),jobHash=id("VERION_JOB_V1:"+t.jobId),wallet=t.feeWalletAddress;
 if(!confirmed?.hash||confirmed.timestamp<=meta.deadline||confirmed.number!==head.number-11||confirmed.timestamp>head.timestamp||await router.settled(jobHash,{blockTag:head.number})!==false||await router.settled(jobHash,{blockTag:confirmed.number})!==false||await provider.getTransactionCount(wallet,head.number)!==0||await provider.getTransactionCount(wallet,confirmed.number)!==0||await provider.getTransactionCount(wallet,"pending")!==0||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash)throw deny();
 return {schemaStatus:meta.schemaStatus,generation:meta.generation,priorDeadline:meta.deadline,previousExpiryConfirmed:true,confirmedBlock:confirmed.number,confirmedBlockHash:confirmed.hash,confirmedTimestamp:confirmed.timestamp};
}

// Map the selected append-only version to the original exact fee review.
// Historical owner signatures and current signatures must both match.
export function validateVersionedWorkerAuthorization({row,previous,old,oldIdentity,owner,now}={}){
 const a=row,pkg=a?.package,deadline=Number(a?.deadline),verifiedAt=Number(a?.verified_at);
 if(!a||a.job_id!==t.jobId||!Number.isSafeInteger(a.generation)||a.generation<3||!previous||previous.generation!==a.generation-1||a.previous_proof_digest!==previous.proof_digest||a.previous_voucher_digest!==previous.voucher_digest||Number(a.confirmed_timestamp)<=Number(previous.deadline)||!Number.isSafeInteger(now)||!Number.isSafeInteger(verifiedAt)||verifiedAt>now||deadline-now<=35||pkg.deadline!==deadline||String(pkg.epoch)!==String(a.epoch)||BigInt(a.epoch)<BigInt(previous.epoch))throw deny();
 const past=verifyFeeOperatorPackage({pkg:previous.package,owner,now:Number(previous.verified_at)});
 if(past.jobId!==t.jobId||past.proofDigest!==previous.proof_digest||past.voucherDigest!==previous.voucher_digest||past.deadline!==Number(previous.deadline))throw deny();
 for(const time of [verifiedAt,now]){
  const v=verifyFeeOperatorPackage({pkg,owner,now:time});
  if(v.jobId!==t.jobId||v.proofDigest!==a.proof_digest||v.voucherDigest!==a.voucher_digest||v.deadline!==deadline)throw deny();
 }
 const checked=verifyFeeWalletReview({binding:pkg.ownerReview.binding,legacy:pkg.ownerReview.legacy,expiresAt:pkg.ownerReview.expiresAt,signature:pkg.ownerReview.signature,now});
 const strip=({expiresAt,...rest})=>rest;
 if(!oldIdentity||!old||old.job_id!==t.jobId||Number(old.deadline)>=verifiedAt||BigInt(a.epoch)<BigInt(old.epoch)||!isDeepStrictEqual(oldIdentity.binding,checked.binding)||!isDeepStrictEqual(oldIdentity.legacy,pkg.ownerReview.legacy)||!isDeepStrictEqual(strip(old.consent),strip(pkg.consent))||!isDeepStrictEqual(old.fee_terms,pkg.feeTerms)||old.evidence_digest!==pkg.evidenceDigest)throw deny();
 return {generation:a.generation,pkg,identity:{binding:checked.binding,legacy:pkg.ownerReview.legacy,reviewDigest:checked.reviewDigest,reviewedAt:verifiedAt,expiresAt:deadline},reservation:{...old,proof_digest:a.proof_digest,voucher_digest:a.voucher_digest,consent:pkg.consent,fee_terms:pkg.feeTerms,owner_signature:pkg.ownerSignature,epoch:String(a.epoch),deadline,reserved_at:verifiedAt}};
}
export async function readLiveVersionedScope({client,env,now,expectedGeneration}={}){
 await assertVersionedSchemaActive(client,env);
 await assertGenerationNoExecution(client);
 await assertVersionedNoAttempt(client);
 const {rows:[current]}=await client.query("SELECT generation FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[t.jobId]);
 if(current?.generation===2)return null;
 if(!Number.isSafeInteger(current?.generation)||current.generation<3||expectedGeneration!==undefined&&current.generation!==expectedGeneration)throw deny();
 const {rows:[row]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_authorization_versions WHERE job_id=$1 AND generation=$2",[t.jobId,current.generation]);
 if(!row||Number(row.deadline)<=now)return null;
 const {rows:[previous]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_authorization_history WHERE job_id=$1 AND generation=$2",[t.jobId,current.generation-1]);
 const {rows:[old]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[t.jobId]);
 const oldIdentity=await readJournaledFeeIdentity({client,jobId:t.jobId});
 return validateVersionedWorkerAuthorization({row,previous,old,oldIdentity,owner:env.ROUTER_TEST_OWNER,now});
}

// Generation 4 diagnostic only: the active predecessor must be exactly 3.
// Keep the frozen-generation-2 activation observer unchanged.
export function validateGeneration4Prior({prior,voucher,head,confirmed,keyDigest}={}){
 const deadline=Number(prior?.deadline),verifiedAt=Number(prior?.verified_at),issuedAt=Number(voucher?.issued_at);
 if(prior?.generation!==3||prior.job_id!==t.jobId||voucher?.job_id!==t.jobId||voucher.generation!==3||
  voucher.proof_digest!==prior.proof_digest||voucher.voucher_digest!==prior.voucher_digest||voucher.key_digest!==keyDigest||
  !Number.isSafeInteger(deadline)||!Number.isSafeInteger(verifiedAt)||!Number.isSafeInteger(issuedAt)||issuedAt<verifiedAt||issuedAt>=deadline||
  !head?.hash||!confirmed?.hash||!Number.isSafeInteger(head.number)||!Number.isSafeInteger(confirmed.number)||confirmed.number!==head.number-11||
  !Number.isSafeInteger(head.timestamp)||!Number.isSafeInteger(confirmed.timestamp)||confirmed.timestamp<=deadline||confirmed.timestamp>head.timestamp)throw deny();
 return {schemaStatus:"versioned_schema_active",generation:3,nextGeneration:4,priorDeadline:deadline,previousExpiryConfirmed:true,confirmedBlock:confirmed.number};
}
export async function readExpiredGeneration4Scope({client,provider,env,owner,head}={}){
 await assertVersionedSchemaActive(client,env);await assertGenerationNoExecution(client);await assertVersionedNoAttempt(client);
 if(getAddress(owner)!==getAddress(env.ROUTER_TEST_OWNER))throw deny();
 const {rows:[prior]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[t.jobId]);
 if(prior?.generation!==3)throw deny();
 const previous=await readLiveVersionedScope({client,env,now:Number(prior.verified_at),expectedGeneration:3});
 if(previous?.generation!==3||previous.reservation.proof_digest!==prior.proof_digest||previous.reservation.voucher_digest!==prior.voucher_digest)throw deny();
 const {rows:[job]}=await client.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId]);
 if(job?.status!=="pending"||job.approval_signature!==null)throw deny();
 const {rows:[voucher]}=await client.query("SELECT job_id,generation,proof_digest,voucher_digest,key_digest,issued_at FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=$1 AND generation=3",[t.jobId]);
 if(!Number.isSafeInteger(head?.number)||head.number<12)throw deny();
 const confirmed=await provider.getBlock(head.number-11);
 const result=validateGeneration4Prior({prior,voucher,head,confirmed,keyDigest:env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST});
 const router=new Contract(d.router,ROUTER_ABI,provider),jobHash=id("VERION_JOB_V1:"+t.jobId),wallet=t.feeWalletAddress;
 const [settled,confirmedSettled,nonce,confirmedNonce,pendingNonce,latestNonce,canonical,canonicalConfirmed,network]=await Promise.all([
  router.settled(jobHash,{blockTag:head.number}),router.settled(jobHash,{blockTag:confirmed.number}),
  provider.getTransactionCount(wallet,head.number),provider.getTransactionCount(wallet,confirmed.number),
  provider.getTransactionCount(wallet,"pending"),provider.getTransactionCount(wallet,"latest"),
  provider.getBlock(head.number),provider.getBlock(confirmed.number),provider.getNetwork()]);
 if(settled!==false||confirmedSettled!==false||[nonce,confirmedNonce,pendingNonce,latestNonce].some(n=>n!==0)||canonical?.hash!==head.hash||canonicalConfirmed?.hash!==confirmed.hash||network.chainId!==4663n)throw deny();
 return result;
}

// Exact generation-4 incident: unlike generation 3, no verifier voucher
// was observed. Do not infer a clean journal merely from missing log lines.
export function validateExpiredGeneration4NoVoucher({prior,voucherCount,head,confirmed}={}){
 const deadline=Number(prior?.deadline),verifiedAt=Number(prior?.verified_at);
 if(prior?.job_id!==t.jobId||prior.generation!==4||voucherCount!==0||
 !Number.isSafeInteger(deadline)||!Number.isSafeInteger(verifiedAt)||verifiedAt>=deadline||
 !head?.hash||!confirmed?.hash||!Number.isSafeInteger(head.number)||!Number.isSafeInteger(confirmed.number)||confirmed.number!==head.number-11||
 !Number.isSafeInteger(head.timestamp)||!Number.isSafeInteger(confirmed.timestamp)||confirmed.timestamp<=deadline||confirmed.timestamp>head.timestamp)throw deny();
 return {schemaStatus:"versioned_schema_active",generation:4,nextGeneration:5,priorDeadline:deadline,previousExpiryConfirmed:true,voucherCount:0,confirmedBlock:confirmed.number};
}
export async function readExpiredGeneration4NoVoucher({client,provider,env,owner,head}={}){
 await assertVersionedSchemaActive(client,env);await assertGenerationNoExecution(client);await assertVersionedNoAttempt(client);
 if(getAddress(owner)!==getAddress(env.ROUTER_TEST_OWNER))throw deny();
 const {rows:[prior]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[t.jobId]);
 if(prior?.generation!==4)throw deny();
 const previous=await readLiveVersionedScope({client,env,now:Number(prior.verified_at),expectedGeneration:4});
 if(previous?.generation!==4||previous.reservation.proof_digest!==prior.proof_digest||previous.reservation.voucher_digest!==prior.voucher_digest)throw deny();
 const {rows:[job]}=await client.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId]);
 if(job?.status!=="pending"||job.approval_signature!==null)throw deny();
 const {rows:[v]}=await client.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=$1 AND generation=4",[t.jobId]);
 if(!Number.isSafeInteger(head?.number)||head.number<12)throw deny();
 const confirmed=await provider.getBlock(head.number-11);
 const result=validateExpiredGeneration4NoVoucher({prior,voucherCount:v?.n,head,confirmed});
 const router=new Contract(d.router,ROUTER_ABI,provider),jobHash=id("VERION_JOB_V1:"+t.jobId),wallet=t.feeWalletAddress;
 const [settled,confirmedSettled,nonce,confirmedNonce,pendingNonce,latestNonce,canonical,canonicalConfirmed,network]=await Promise.all([
 router.settled(jobHash,{blockTag:head.number}),router.settled(jobHash,{blockTag:confirmed.number}),
 provider.getTransactionCount(wallet,head.number),provider.getTransactionCount(wallet,confirmed.number),
 provider.getTransactionCount(wallet,"pending"),provider.getTransactionCount(wallet,"latest"),provider.getBlock(head.number),provider.getBlock(confirmed.number),provider.getNetwork()]);
 if(settled!==false||confirmedSettled!==false||[nonce,confirmedNonce,pendingNonce,latestNonce].some(n=>n!==0)||canonical?.hash!==head.hash||canonicalConfirmed?.hash!==confirmed.hash||network.chainId!==4663n)throw deny();
 return {...result,nonce:0,attemptCount:0,hashCount:0,outcomeCount:0,onChainSettled:false};
}
