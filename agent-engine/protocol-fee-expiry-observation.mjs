import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {Contract,JsonRpcProvider,id} from "ethers";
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
export async function observeFeeRecovery({pool,provider,env=process.env}={}){
 const blocked={...closed,status:"recovery_observation_incomplete"};
 let c;
 try{
 if(env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.RAILWAY_SERVICE_NAME!=="nevocops-payment-worker"||env.VERION_PROTOCOL_FEE_BROADCAST_ENABLED==="true"||env.PAYMENT_EXECUTION_ENABLED==="true"||env.SETTLEMENT_EXECUTION_ENABLED==="true"||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal")return blocked;
 if((await provider.getNetwork()).chainId!==4663n)return blocked;
 await verifyFeeRouteRelease(provider);
 c=await pool.connect();
 await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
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
 return {...classifyFeeRecovery(s),jobId:target.jobId,block:head.number,...s,epoch:reservation?.epoch??null,proofDigest:reservation?.proof_digest??null,voucherDigest:reservation?.voucher_digest??null};
 }catch{return blocked;}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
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
