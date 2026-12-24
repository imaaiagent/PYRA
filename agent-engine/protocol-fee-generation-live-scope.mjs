// Internal exact-job worker gate and journal mapping. No browser input.
import {readFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {getAddress} from "ethers";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {recoveryAuthorizationAvailable} from "./protocol-fee-browser-authorization.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const deny=()=>Error("Generation worker blocked"),addr=x=>getAddress(x).toLowerCase();
const disabled=["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED","VERION_PROTOCOL_FEE_VERIFIER_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED"];
export function generationWorkerGate({pool,env={},role}={}){
 try{
  if(!["payment","verifier"].includes(role)||env.VERION_GENERATION_WORKER_ENABLED!=="true"||env.VERION_GENERATION_EXECUTION_RELEASE!=="generation2-exact-job-v1"||env.VERION_GENERATION_SCHEMA_INSTALL_ENABLED==="true"||env.VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED==="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.STANDARD_PRIVY_HANDOFF_ROLE!==role||env.RAILWAY_SERVICE_NAME!==(role==="payment"?"nevocops-payment-worker":"nevocops-job-worker")||env.VERION_PROTOCOL_FEE_TEST_JOB_ID!==t.jobId||disabled.some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)return false;
  const u=new URL(env.ROBINHOOD_DATABASE_URL);
  if(u.hostname!=="postgres-f-so.railway.internal"||u.pathname!=="/railway"||addr(env.VERION_PROTOCOL_FEE_WALLET_ADDRESS)!==addr(t.feeWalletAddress))return false;
  if(role==="verifier")return !!env.ROUTER_VERIFIER_PRIVATE_KEY&&!!env.STANDARD_PRIVY_HANDOFF_PUBLIC_KEY&&!env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY&&!env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY&&!env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET&&!env.STANDARD_PRIVY_RUNTIME_AUTH_KEY&&!env.ROUTER_RELAYER_PRIVATE_KEY;
  return !env.ROUTER_VERIFIER_PRIVATE_KEY&&!env.ROUTER_RELAYER_PRIVATE_KEY&&!!env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY&&!!env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY&&!!env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET;
 }catch{return false;}
}
export async function assertGenerationSchemaReady(client,env){
 const {rows:[db]}=await client.query("SELECT current_database() AS name");
 if(db?.name!=="railway"||!await recoveryAuthorizationAvailable(client,{...env,VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED:"true"}))throw deny();
}
// Verify stored successor signatures at the historical intake time and now.
// The old immutable reservation remains intact and must match all terms
// except its expired deadline and epoch. No caller-controlled package.
export async function readLiveGenerationScope({client,env,now}){
 await assertGenerationSchemaReady(client,env);
 const {rows}=await client.query("SELECT a.*,p.deadline,p.epoch::text,p.previous_proof_digest,p.previous_voucher_digest,c.state,c.successor_proof_digest,c.successor_voucher_digest FROM nevo_robinhood.protocol_fee_generation_authorizations a JOIN nevo_robinhood.protocol_fee_successor_proposals p USING(job_id) JOIN nevo_robinhood.protocol_fee_generation_cutovers c USING(job_id) WHERE a.job_id=$1",[t.jobId]);
 if(rows.length===0)return null;
 if(rows.length!==1)throw deny();
 const a=rows[0],pkg=a.package,deadline=Number(a.deadline),verifiedAt=Number(a.verified_at),owner=addr(env.ROUTER_TEST_OWNER);
 if(a.generation!==2||a.state!=="blocked_pending_worker_upgrade"||!Number.isSafeInteger(now)||!Number.isSafeInteger(verifiedAt)||verifiedAt>now||deadline-now<=35||pkg.deadline!==deadline||pkg.epoch!==a.epoch||a.proof_digest!==a.successor_proof_digest||a.voucher_digest!==a.successor_voucher_digest)throw deny();
 for(const time of [verifiedAt,now]){
  const v=verifyFeeOperatorPackage({pkg,owner,now:time});
  if(v.jobId!==t.jobId||v.proofDigest!==a.proof_digest||v.voucherDigest!==a.voucher_digest)throw deny();
 }
 const oldIdentity=await readJournaledFeeIdentity({client,jobId:t.jobId});
 const {rows:[old]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[t.jobId]);
 const checked=verifyFeeWalletReview({binding:pkg.ownerReview.binding,legacy:pkg.ownerReview.legacy,expiresAt:pkg.ownerReview.expiresAt,signature:pkg.ownerReview.signature,now});
 const strip=({expiresAt,...rest})=>rest;
 if(!oldIdentity||!old||old.proof_digest!==a.previous_proof_digest||old.voucher_digest!==a.previous_voucher_digest||Number(old.deadline)>=verifiedAt||BigInt(a.epoch)<BigInt(old.epoch)||!isDeepStrictEqual(oldIdentity.binding,checked.binding)||!isDeepStrictEqual(oldIdentity.legacy,pkg.ownerReview.legacy)||!isDeepStrictEqual(strip(old.consent),strip(pkg.consent))||!isDeepStrictEqual(old.fee_terms,pkg.feeTerms)||old.evidence_digest!==pkg.evidenceDigest)throw deny();
 const identity={binding:checked.binding,legacy:pkg.ownerReview.legacy,reviewDigest:checked.reviewDigest,reviewedAt:verifiedAt,expiresAt:deadline};
 const reservation={...old,proof_digest:a.proof_digest,voucher_digest:a.voucher_digest,consent:pkg.consent,fee_terms:pkg.feeTerms,owner_signature:pkg.ownerSignature,epoch:a.epoch,deadline,reserved_at:verifiedAt};
 return {pkg,identity,reservation};
}
export async function assertGenerationNoExecution(client){
 for(const table of ["protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes","protocol_fee_receipt_links","confirmed_job_payments","router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","privy_production_consents","privy_voucher_reservations","privy_execution_attempts","standard_job_consents","agent_aa_attempts","privy_voucher_handoffs","privy_execution_hashes","privy_execution_receipts","router_relay_attempts","protocol_fee_generation_attempts","protocol_fee_generation_hashes","protocol_fee_generation_outcomes"]){
  const {rows:[p]}=await client.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+table]);
  if(typeof p?.present!=="boolean"||(!p.present&&(table.startsWith("protocol_fee_")||table==="confirmed_job_payments")))throw deny();
  if(p.present){const {rows:[x]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+" WHERE job_id=$1) AS conflict",[t.jobId]);if(x?.conflict!==false)throw deny();}
 }
}
