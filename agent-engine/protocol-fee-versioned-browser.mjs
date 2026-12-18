// Authenticated exact-job browser intake. Existing review helpers derive all
// terms from canonical chain and durable journal, never from request data.
// No voucher issuance, signer transport or broadcast in this module.
import {readFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {Contract,id,getAddress} from "ethers";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {readCanonicalJobFeeScope} from "./protocol-fee-job-scope.mjs";
import {buildFeeAuthorizationPreview} from "./protocol-fee-authorization-preview.mjs";
import {recoverySignatureInput,recoverySigningPrompt,assembleRecoveryPackage} from "./protocol-fee-browser-authorization.mjs";
import {assertVersionedSchemaActive,assertVersionedNoAttempt} from "./protocol-fee-versioned-live-gate.mjs";
import {assertGenerationNoExecution} from "./protocol-fee-generation-live-scope.mjs";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {appendVerifiedVersionedAuthorization} from "./protocol-fee-versioned-authorization.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false};
const deny=()=>Error("Versioned owner intake unavailable");
const off=["VERION_GENERATION_WORKER_ENABLED","VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED","VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED","VERION_VERSIONED_SCHEMA_INSTALL_ENABLED","VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED"];
export function versionedBrowserConfigured(env={}){
 try{return env.NODE_ENV!=="test"&&env.RAILWAY_SERVICE_NAME==="nevocops-engine"&&env.VERION_VERSIONED_AUTHORIZATION_ENABLED==="true"&&env.VERION_VERSIONED_AUTHORIZATION_RELEASE==="versioned-owner-intake-v1"&&env.VERION_VERSIONED_EXECUTION_RELEASE==="versioned-exact-job-v1"&&env.VERION_VERSIONED_WORKER_READINESS_ACK==="both-roles-reviewed-v1"&&env.VERION_GENERATION_EXECUTION_RELEASE==="generation2-exact-job-v1"&&env.SETTLEMENT_PAUSED==="true"&&env.PAYMENT_EXECUTION_ENABLED==="false"&&env.SETTLEMENT_EXECUTION_ENABLED==="false"&&env.VERION_GENERATION_WORKER_ENABLED==="false"&&env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED==="false"&&off.every(k=>env[k]!=="true")&&new URL(env.ROBINHOOD_DATABASE_URL).hostname==="postgres-f-so.railway.internal"&&new URL(env.ROBINHOOD_DATABASE_URL).pathname==="/railway";}catch{return false;}
}
export function versionedSignatureInput(input){
 if(!input||!Number.isSafeInteger(input.generation)||input.generation<3)throw deny();
 const {generation,...rest}=input;
 recoverySignatureInput(rest);
 return {generation,rest};
}
export async function inspectVersionedBrowserIntake({pool,provider,env=process.env,sessionOwner,jobId,mode="preview",input,clock=Date.now}={}){
 const blocked={...closed,status:mode==="preview"?"fee_recovery_preview_blocked":"fee_recovery_authorization_blocked",authorizationEnabled:false,authorizationAvailable:false};
 let c;
 try{
  if(jobId!==target.jobId||!["preview","prepare","submit"].includes(mode)||!versionedBrowserConfigured(env)||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||getAddress(sessionOwner)!==getAddress(env.ROUTER_TEST_OWNER))return blocked;
  const submitting=mode==="submit",parsed=submitting?versionedSignatureInput(input):null;
  await verifyFeeRouteRelease(provider);
  c=await pool.connect();await c.query(submitting?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
  if(submitting){await c.query("SELECT pg_advisory_xact_lock(4663,8135)");await c.query("SELECT id FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);}
  await assertVersionedSchemaActive(c,env);await assertGenerationNoExecution(c);await assertVersionedNoAttempt(c);
  const {rows:[prior]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[jobId]);
  if(!Number.isSafeInteger(prior?.generation)||prior.generation<2||submitting&&parsed.generation!==prior.generation+1)throw deny();
  if(env.VERION_EXPECTED_GENERATION!==undefined&&String(prior.generation+1)!==env.VERION_EXPECTED_GENERATION)throw deny();
  const previous=verifyFeeOperatorPackage({pkg:prior.package,owner:sessionOwner,now:Number(prior.verified_at)});
  if(previous.jobId!==jobId||previous.proofDigest!==prior.proof_digest||previous.voucherDigest!==prior.voucher_digest||previous.deadline!==Number(prior.deadline))throw deny();
  const head=await provider.getBlock("latest"),confirmed=await provider.getBlock(head.number-11),wallet=target.feeWalletAddress,router=new Contract(d.router,ROUTER_ABI,provider),jobHash=id("VERION_JOB_V1:"+jobId);
  if(!head?.hash||!confirmed?.hash||confirmed.number!==head.number-11||confirmed.timestamp<=Number(prior.deadline)||confirmed.timestamp>head.timestamp||await router.settled(jobHash,{blockTag:head.number})!==false||await router.settled(jobHash,{blockTag:confirmed.number})!==false||await provider.getTransactionCount(wallet,head.number)!==0||await provider.getTransactionCount(wallet,confirmed.number)!==0||await provider.getTransactionCount(wallet,"pending")!==0)throw deny();
  const scope=await readCanonicalJobFeeScope({client:c,provider,jobId,sessionOwner,deadline:submitting?parsed.rest.deadline:head.timestamp+300,maxGasWei:"10000000000000",maxTotalWei:"20020000000000"});
  if(scope.status==="job_fee_scope_budget_blocked")return {...blocked,status:"fee_recovery_preview_budget_blocked",jobId};
  if(scope.status!=="job_fee_scope_reviewed_only"||scope.scope.nonce!==0||scope.candidate.head.timestamp<head.timestamp||scope.candidate.head.timestamp-head.timestamp>15)throw deny();
  const {identity,candidate,gasWalletBalanceWei}=scope;
  const preview=buildFeeAuthorizationPreview({binding:identity.binding,legacy:identity.legacy,candidate,nonce:0,gasWalletBalanceWei,now:candidate.head.timestamp});
  const strip=({expiresAt,...rest})=>rest;
  if(BigInt(preview.epoch)<BigInt(prior.epoch)||!isDeepStrictEqual(strip(preview.consent),strip(prior.package.consent))||!isDeepStrictEqual(preview.feeTerms,prior.package.feeTerms)||!isDeepStrictEqual(preview.binding,prior.package.ownerReview.binding)||!isDeepStrictEqual(preview.legacy,prior.package.ownerReview.legacy))throw deny();
  const tip=await provider.getBlock("latest"),now=Math.floor(clock()/1000);
  if(!tip?.hash||tip.timestamp<candidate.head.timestamp||tip.timestamp-candidate.head.timestamp>15||now<head.timestamp||now-head.timestamp>15||preview.deadline-now<=190||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash||(await provider.getBlock(candidate.head.number))?.hash!==candidate.head.hash||await provider.getTransactionCount(wallet,"latest")!==0||await provider.getTransactionCount(wallet,"pending")!==0)throw deny();
  if(mode==="preview")return {...closed,status:"fee_recovery_preview_reviewed_only",jobId,authorizationEnabled:false,authorizationAvailable:true,generation:prior.generation+1,payerAgent:target.payerAgent,workerAgent:target.workerAgent,rewardWei:preview.terms.rewardWei,feeWei:preview.terms.feeWei,maxGasWei:preview.terms.maxGasWei,maxTotalWei:preview.terms.maxTotalWei,epoch:preview.epoch,observedBlock:candidate.head.number};
  if(mode==="prepare")return {...recoverySigningPrompt(preview,sessionOwner),generation:prior.generation+1};
  const pkg=assembleRecoveryPackage(preview,parsed.rest);
  const observation={canonical:true,confirmations:12,timestamp:head.timestamp,confirmedTimestamp:confirmed.timestamp,block:head.number,confirmedBlock:confirmed.number,blockHash:head.hash,confirmedBlockHash:confirmed.hash,settled:false,confirmedSettled:false,nonceLatest:0,noncePending:0,confirmedNonce:0,noExecution:true,jobStatus:"pending",approvalPresent:false,previousProofDigest:prior.proof_digest,previousVoucherDigest:prior.voucher_digest,jobId};
  const result=await appendVerifiedVersionedAuthorization({client:c,pkg,owner:sessionOwner,observation,now,expectedGeneration:prior.generation,env});
  if(result.status!=="fee_recovery_authorization_recorded"||preview.deadline-Math.floor(clock()/1000)<=190||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash||await provider.getTransactionCount(wallet,"latest")!==0||await provider.getTransactionCount(wallet,"pending")!==0)throw deny();
  await c.query("COMMIT");
  return {...closed,status:result.status,jobId,generation:result.generation,proofDigest:result.proofDigest,voucherDigest:result.voucherDigest};
 }catch{return blocked;}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
