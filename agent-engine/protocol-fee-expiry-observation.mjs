import {recoveryAuthorizationConfigured,recoveryAuthorizationAvailable,recoverySignatureInput,recoverySigningPrompt,assembleRecoveryPackage} from "./protocol-fee-browser-authorization.mjs";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {Contract,JsonRpcProvider,id,getAddress,keccak256} from "ethers";
import pg from "pg";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false};
const tables=["protocol_fee_wallet_reviews","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes","protocol_fee_receipt_links","confirmed_job_payments","router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","privy_production_consents","privy_voucher_reservations","privy_execution_attempts","standard_job_consents","agent_aa_attempts","privy_voucher_handoffs","privy_execution_hashes","privy_execution_receipts","router_relay_attempts"];
const required=new Set(tables.filter(t=>t.startsWith("protocol_fee_")||t==="confirmed_job_payments"));
const identityTables=new Set(["protocol_fee_wallet_reviews","protocol_fee_reservations"]);
// Observations are never authorization. Unknown state or potential prior execution
// is deliberately more restrictive than an expired reservation.
export function classifyFeeRecovery(s){
 const out=(status)=>({...closed,status});
 if(!s||s.canonical!==true||!Number.isSafeInteger(s.timestamp)||typeof s.settled!=="boolean"||!Number.isSafeInteger(s.nonceLatest)||!Number.isSafeInteger(s.noncePending)||s.nonceLatest<0||s.noncePending<0||!s.counts||!tables.every(t=>Number.isSafeInteger(s.counts[t])&&s.counts[t]>=0))return out("recovery_observation_incomplete");
 if(s.settled||s.counts.protocol_fee_outcomes||s.counts.protocol_fee_hashes||s.counts.protocol_fee_receipt_links||s.counts.confirmed_job_payments)return out("reconcile_existing_chain_or_receipt");
 if(s.counts.protocol_fee_attempts||s.nonceLatest!==0||s.noncePending!==0||tables.some(t=>!identityTables.has(t)&&s.counts[t]>0))return out("prior_execution_or_conflict_review_required");
 if(s.jobStatus!=="pending"||s.approvalPresent!==false)return out("job_state_review_required");
 if(s.counts.protocol_fee_reservations===0&&s.counts.protocol_fee_wallet_reviews===0)return out("no_reservation_observed");
 if(s.counts.protocol_fee_reservations!==1||s.counts.protocol_fee_wallet_reviews!==1||!Number.isSafeInteger(s.deadline))return out("reservation_integrity_review_required");
 if(s.timestamp<s.deadline)return out("reservation_window_active");
 if(!Number.isSafeInteger(s.confirmedTimestamp)||s.confirmedTimestamp>s.timestamp||s.confirmedTimestamp<s.deadline)return out("expiry_confirmation_pending");
 return out("expired_reservation_no_attempt_observed");
}
// Exact job read-only observation, no keys, signatures, raw payloads or URLs in output.
async function inspectRecovery({pool,provider,env=process.env,pkg,clock=Date.now,previewOwner,authorizationMode,input}={}){
 const blocked={...closed,status:"recovery_observation_incomplete"};
 let c;
 try{
 const browserPreview=previewOwner!==undefined;
 const signing=authorizationMode==="prepare"||authorizationMode==="submit",submitting=authorizationMode==="submit";
 if(signing&&!recoveryAuthorizationConfigured(env))return blocked;
 if(submitting)recoverySignatureInput(input);
 const unsafeFlags=["VERION_PROTOCOL_FEE_BROADCAST_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED"];
 if(env.SETTLEMENT_PAUSED!=="true"||unsafeFlags.some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal")return blocked;
 if(browserPreview){
  if(pkg!==undefined||env.VERION_FEE_RECOVERY_PREVIEW_ENABLED!=="true"||getAddress(previewOwner)!==getAddress(env.ROUTER_TEST_OWNER))return blocked;
 }else if(env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.RAILWAY_SERVICE_NAME!=="nevocops-payment-worker")return blocked;
 if((await provider.getNetwork()).chainId!==4663n)return blocked;
 await verifyFeeRouteRelease(provider);
 c=await pool.connect();
 await c.query(submitting?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 if(submitting){await c.query("SET LOCAL lock_timeout='3s'");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");await c.query("SELECT id FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[target.jobId]);}
 if(signing&&!await recoveryAuthorizationAvailable(c,env))return blocked;
 await c.query("SET LOCAL statement_timeout='10000ms'; SET LOCAL idle_in_transaction_session_timeout='45000ms'");
 const {rows:[j]}=await c.query("SELECT status,approval_signature IS NOT NULL AS approved FROM nevo_robinhood.jobs WHERE id=$1",[target.jobId]);
 if(!j)return blocked;
 const counts={};
 for(const t of tables){
  const {rows:[p]}=await c.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+t]);
  if(!p?.present&&required.has(t))return blocked;
  if(!p?.present){counts[t]=0;continue;}
  const {rows:[r]}=await c.query("SELECT count(*)::integer AS n FROM nevo_robinhood."+t+" WHERE job_id=$1",[target.jobId]);
  counts[t]=r.n;
 }
 const {rows:[reservation]}=await c.query("SELECT deadline,epoch::text,proof_digest,voucher_digest FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[target.jobId]);
 const head=await provider.getBlock("latest");
 const router=new Contract(d.router,ROUTER_ABI,provider);
 const wallet=target.feeWalletAddress;
 const [settled,nonceLatest,noncePending]=await Promise.all([router.settled(id("VERION_JOB_V1:"+target.jobId),{blockTag:head.number}),provider.getTransactionCount(wallet,head.number),provider.getTransactionCount(wallet,"pending")]);
 // Twelve confirmations, not a claim of irreversible chain finality.
 const confirmed=head.number>=11?await provider.getBlock(head.number-11):null;
 const confirmedSettled=confirmed?await router.settled(id("VERION_JOB_V1:"+target.jobId),{blockTag:confirmed.number}):null;
 const [last,lastConfirmed]=await Promise.all([provider.getBlock(head.number),confirmed?provider.getBlock(confirmed.number):Promise.resolve(null)]);
 const s={canonical:!!head.hash&&last?.hash===head.hash&&!!confirmed?.hash&&lastConfirmed?.hash===confirmed.hash&&confirmed.number===head.number-11&&Number.isSafeInteger(confirmed.timestamp)&&confirmed.timestamp<=head.timestamp&&typeof confirmedSettled==="boolean"&&(await provider.getNetwork()).chainId===4663n,timestamp:head.timestamp,confirmedTimestamp:confirmed?.timestamp??null,settled:settled===true||confirmedSettled===true?true:settled===false&&confirmedSettled===false?false:null,nonceLatest,noncePending,counts,jobStatus:j.status,approvalPresent:j.approved,deadline:reservation?Number(reservation.deadline):null};
 const observation={...classifyFeeRecovery(s),jobId:target.jobId,block:head.number,...s,epoch:reservation?.epoch??null,proofDigest:reservation?.proof_digest??null,voucherDigest:reservation?.voucher_digest??null};
 if(browserPreview){
  if(observation.status!=="expired_reservation_no_attempt_observed")return blocked;
  // Read-only owner preview: no signing prompts, no package or private
  // provider identifiers exposed to a browser. Actual intake is not enabled.
  const {readCanonicalJobFeeScope}=await import("./protocol-fee-job-scope.mjs");
  const {buildFeeAuthorizationPreview}=await import("./protocol-fee-authorization-preview.mjs");
  for(const t of ["protocol_fee_successor_proposals","protocol_fee_generation_cutovers","protocol_fee_generation_authorizations","protocol_fee_generation_vouchers","protocol_fee_generation_attempts","protocol_fee_generation_hashes","protocol_fee_generation_outcomes"]){
   const {rows:[p]}=await c.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+t]);
   if(typeof p?.present!=="boolean")return blocked;
   if(p.present){
    const {rows:[n]}=await c.query("SELECT count(*)::integer AS n FROM nevo_robinhood."+t+" WHERE job_id=$1",[target.jobId]);
    if(n?.n!==0)return blocked;
   }
  }
  const scoped=await readCanonicalJobFeeScope({client:c,provider,jobId:target.jobId,sessionOwner:previewOwner,deadline:submitting?input.deadline:head.timestamp+300,maxGasWei:"10000000000000",maxTotalWei:"20020000000000"});
  if(scoped.status==="job_fee_scope_budget_blocked")return {...closed,status:"fee_recovery_preview_budget_blocked",jobId:target.jobId,authorizationEnabled:false};
  if(scoped.status!=="job_fee_scope_reviewed_only")return blocked;
  const {candidate,identity,gasWalletBalanceWei:balance}=scoped;
  if(scoped.scope.nonce!==nonceLatest||candidate.head.timestamp<head.timestamp||candidate.head.timestamp-head.timestamp>15||BigInt(candidate.typed.message.epoch)<BigInt(observation.epoch)||candidate.typed.message.evidenceDigest!==target.evidenceDigest)return blocked;
  const preview=buildFeeAuthorizationPreview({binding:identity.binding,legacy:identity.legacy,candidate,nonce:nonceLatest,gasWalletBalanceWei:balance,now:candidate.head.timestamp});
  const tip=await provider.getBlock("latest");
  if(!tip?.hash||tip.timestamp<candidate.head.timestamp||tip.timestamp-candidate.head.timestamp>15||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash||(await provider.getBlock(candidate.head.number))?.hash!==candidate.head.hash||await provider.getTransactionCount(wallet,"latest")!==0||await provider.getTransactionCount(wallet,"pending")!==0)return blocked;
  if(signing){
   const now=Math.floor(clock()/1000);
   if(!Number.isSafeInteger(now)||now<observation.timestamp||now-observation.timestamp>15||preview.deadline-now<=190)return blocked;
   // Reject changes to the historical fixed fee/owner/verifier scope before
   // requesting signatures. The full cryptographic check is repeated on POST.
   const {rows:[prior]}=await c.query("SELECT consent,fee_terms FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[target.jobId]);
   const {isDeepStrictEqual}=await import("node:util");
   const withoutExpiry=({expiresAt,...rest})=>rest;
   if(!prior||!isDeepStrictEqual(withoutExpiry(prior.consent),withoutExpiry(preview.consent))||!isDeepStrictEqual(prior.fee_terms,preview.feeTerms))return blocked;
   if(!submitting)return recoverySigningPrompt(preview,previewOwner);
   const pkg=assembleRecoveryPackage(preview,input);
   const {reviewFeeSuccessorFromJournal}=await import("./protocol-fee-successor-review.mjs");
   const reviewed=await reviewFeeSuccessorFromJournal({client:c,pkg,owner:previewOwner,observation,now});
   if(reviewed.status!=="fee_successor_package_reviewed_only"||!await recoveryAuthorizationAvailable(c,env))return blocked;
   const finalHead=await provider.getBlock("latest");
   if(!finalHead?.hash||finalHead.timestamp<observation.timestamp||finalHead.timestamp-observation.timestamp>15||preview.deadline-Math.floor(clock()/1000)<=190||(await provider.getBlock(head.number))?.hash!==head.hash||await provider.getTransactionCount(wallet,"latest")!==0||await provider.getTransactionCount(wallet,"pending")!==0)return blocked;
   const {writeVerifiedGenerationIntake}=await import("./protocol-fee-generation-intake.mjs");
   await writeVerifiedGenerationIntake(c,{r:reviewed,pkg,observation,now});
   await c.query("COMMIT");
   return {...closed,status:"fee_recovery_authorization_recorded",jobId:target.jobId,proofDigest:reviewed.proofDigest,voucherDigest:reviewed.voucherDigest,generation:2};
  }
  const authorizationAvailable=await recoveryAuthorizationAvailable(c,env);
  return {...closed,status:"fee_recovery_preview_reviewed_only",jobId:target.jobId,authorizationEnabled:false,authorizationAvailable,payerAgent:target.payerAgent,workerAgent:target.workerAgent,rewardWei:preview.terms.rewardWei,feeWei:preview.terms.feeWei,maxGasWei:preview.terms.maxGasWei,maxTotalWei:preview.terms.maxTotalWei,epoch:preview.epoch,observedBlock:candidate.head.number};
 }
 if(pkg===undefined)return observation;
 if(observation.status!=="expired_reservation_no_attempt_observed"||env.VERION_PROTOCOL_FEE_SUCCESSOR_REVIEW_ENABLED!=="true"||env.STANDARD_PRIVY_HANDOFF_ROLE!=="payment")return blocked;
 // Check the currently active on-chain owner and policy before reviewing a
 // proposed successor. This does not reserve or authorize execution.
 const addr=x=>getAddress(x).toLowerCase(),at={blockTag:head.number};
 const vault=new Contract(d.vault,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const [agent,policy,allowed,routeCode,routerCode]=await Promise.all([vault.agents(target.payerAgent,at),router.policy(target.payerAgent,at),router.recipientAllowed(target.payerAgent,pkg.epoch,target.workerAgent,at),provider.getCode(d.routeAddress,head.number),provider.getCode(d.router,head.number)]);
 if(addr(agent.owner)!==addr(env.ROUTER_TEST_OWNER)||addr(agent.operator)!==addr(d.router)||addr(policy.owner)!==addr(agent.owner)||addr(policy.terms.verifier)!==addr(pkg.consent.verifier)||String(policy.epoch)!==String(pkg.epoch)||allowed!==true||BigInt(pkg.deadline)>policy.terms.expiresAt||BigInt(target.rewardWei)>policy.terms.maxPayment||BigInt(target.rewardWei)>policy.terms.totalLimit-policy.spentTotal||BigInt(target.rewardWei)>agent.balance||keccak256(routeCode)!==d.routeCodeHash||keccak256(routerCode)!==d.routerCodeHash)return blocked;
 const {reviewFeeSuccessorFromJournal}=await import("./protocol-fee-successor-review.mjs");
 const reviewed=await reviewFeeSuccessorFromJournal({client:c,pkg,owner:agent.owner,observation,now:Math.floor(clock()/1000)});
 const tip=await provider.getBlock("latest");
 if(!tip?.hash||tip.timestamp<head.timestamp||tip.timestamp-head.timestamp>15||tip.timestamp>=pkg.deadline||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash||await provider.getTransactionCount(wallet,"latest")!==0||await provider.getTransactionCount(wallet,"pending")!==0)return blocked;
 return {...reviewed,block:head.number,reviewOnly:true};
 }catch{return blocked;}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
// No caller-provided historical rows, chain observations or owner accepted.
export async function observeFeeRecovery({pool,provider,env=process.env}={}){
 return inspectRecovery({pool,provider,env});
}
export async function reviewObservedFeeSuccessor({pool,provider,env=process.env,pkg,clock=Date.now}={}){
 if(!pkg||env.VERION_PROTOCOL_FEE_SUCCESSOR_REVIEW_ENABLED!=="true"||env.STANDARD_PRIVY_HANDOFF_ROLE!=="payment")return {...closed,status:"fee_successor_package_blocked"};
 return inspectRecovery({pool,provider,env,pkg,clock});
}
// Session-owner route only. No caller-supplied historical data or quote.
export async function previewFeeRecoveryForOwner({pool,provider,env=process.env,sessionOwner,jobId}={}){
 const denied={...closed,status:"fee_recovery_preview_blocked",authorizationEnabled:false};
 if(jobId!==target.jobId||typeof sessionOwner!=="string")return denied;
 const result=await inspectRecovery({pool,provider,env,previewOwner:sessionOwner});
 if(!["fee_recovery_preview_reviewed_only","fee_recovery_preview_budget_blocked"].includes(result.status))return denied;
 return result;
}
// Authenticated session route, no request-controlled policy or amounts.
export async function authorizeFeeRecoveryForOwner({pool,provider,env=process.env,sessionOwner,jobId,mode,input}={}){
 const denied={...closed,status:"fee_recovery_authorization_blocked"};
 if(jobId!==target.jobId||typeof sessionOwner!=="string"||!["prepare","submit"].includes(mode)||!recoveryAuthorizationConfigured(env))return denied;
 const result=await inspectRecovery({pool,provider,env,previewOwner:sessionOwner,authorizationMode:mode,input});
 return ["fee_recovery_signing_prompt","fee_recovery_authorization_recorded"].includes(result.status)?result:denied;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 let pool,provider;
 try{
 const env=process.env;
 if(process.argv.length!==2||new URL(env.ROBINHOOD_RPC_URL).protocol!=="https:"||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal")throw Error("configuration");
 pool=new pg.Pool({connectionString:env.ROBINHOOD_DATABASE_URL,max:1,connectionTimeoutMillis:5000});
 provider=new JsonRpcProvider(env.ROBINHOOD_RPC_URL,undefined,{batchMaxCount:1});
 console.log(JSON.stringify(await observeFeeRecovery({pool,provider,env})));
 }catch{console.log(JSON.stringify({...closed,status:"recovery_observation_incomplete"}));process.exitCode=1;}finally{provider?.destroy();if(pool)await pool.end();}
}
