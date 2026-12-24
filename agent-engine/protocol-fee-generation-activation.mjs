// Separate explicit schema activation, without authorization, signer or send.
// It never deletes a historical reservation or opens any non-pilot job.
import {readFileSync} from "node:fs";
import {observeFeeRecovery} from "./protocol-fee-expiry-observation.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const tables=["protocol_fee_successor_proposals","protocol_fee_generation_cutovers","protocol_fee_generation_authorizations","protocol_fee_generation_attempts","protocol_fee_generation_vouchers","protocol_fee_generation_hashes","protocol_fee_generation_outcomes"];
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false,executionReady:false};
const deny=()=>Error("Generation schema activation blocked");
const conflicts=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","VERION_GENERATION_WORKER_ENABLED","VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED","VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED","VERION_PROTOCOL_FEE_VERIFIER_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE"];
export function generationActivationConfigured({pool,env={}}={}){
 try{
  if(env.VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED!=="true"||env.VERION_GENERATION_SCHEMA_ACTIVATE_ACK!=="exact-job-schema-v1"||env.VERION_GENERATION_EXECUTION_RELEASE!=="generation2-exact-job-v1"||env.RAILWAY_SERVICE_NAME!=="nevocops-payment-worker"||env.STANDARD_PRIVY_HANDOFF_ROLE!=="payment"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_GENERATION_WORKER_ENABLED!=="false"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED!=="false"||env.VERION_PROTOCOL_FEE_TEST_JOB_ID!==t.jobId||env.ROUTER_VERIFIER_PRIVATE_KEY||conflicts.some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)return false;
  const u=new URL(env.ROBINHOOD_DATABASE_URL);
  return u.hostname==="postgres-f-so.railway.internal"&&u.pathname==="/railway"&&env.NODE_ENV!=="test";
 }catch{return false;}
}
// Private DDL primitive. Only the activation transaction and disposable CI
// use it. Every successor journal must be empty, present and frozen.
// The scope fence replaces, rather than merely drops, the freeze.
export async function activateFrozenGenerationSchema(client){
 if(!/^[0-9a-f-]{36}$/.test(t.jobId))throw deny();
 for(const table of tables){
  const {rows:[r]}=await client.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+table]);
  if(r?.present!==true)throw deny();
  const {rows:[n]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+") AS populated");
  if(n?.populated!==false)throw deny();
  const {rows:[g]}=await client.query("SELECT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass($1) AND tgname='a00_generation_schema_only' AND tgenabled='A' AND tgtype=7 AND tgfoid=to_regprocedure('nevo_robinhood.freeze_generation_schema_only()')) AS frozen",["nevo_robinhood."+table]);
  if(g?.frozen!==true)throw deny();
 }
 await client.query("CREATE OR REPLACE FUNCTION nevo_robinhood.guard_generation_exact_job() RETURNS trigger LANGUAGE plpgsql AS $scope$ BEGIN IF NEW.job_id IS DISTINCT FROM '"+t.jobId+"'::uuid THEN RAISE EXCEPTION 'Generation release restricted to exact pilot job'; END IF; RETURN NEW; END; $scope$;");
 for(const table of tables){
  await client.query("CREATE TRIGGER a00_generation_exact_job BEFORE INSERT ON nevo_robinhood."+table+" FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_generation_exact_job()");
  await client.query("ALTER TABLE nevo_robinhood."+table+" ENABLE ALWAYS TRIGGER a00_generation_exact_job");
  await client.query("DROP TRIGGER a00_generation_schema_only ON nevo_robinhood."+table);
 }
 return tables.length;
}
export async function runGenerationSchemaActivation({pool,provider,env={},clock=Date.now}={}){
 if(!generationActivationConfigured({pool,env}))return {...closed,status:"generation_schema_activation_disabled"};
 let c;
 try{
  c=await pool.connect();await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows:[db]}=await c.query("SELECT current_database() AS name");
  if(db?.name!=="railway")throw deny();
  const {rows:[job]}=await c.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[t.jobId]);
  if(job?.status!=="pending"||job.approval_signature!==null)throw deny();
  // Existing diagnostic uses a separate read-only snapshot and confirms
  // expiry on twelve blocks, zero nonce, no attempts and no competing path.
  const observed=await observeFeeRecovery({pool,provider,env});
  const now=Math.floor(clock()/1000);
  if(observed.status!=="expired_reservation_no_attempt_observed"||observed.jobId!==t.jobId||!Number.isSafeInteger(now)||now<observed.timestamp||now-observed.timestamp>15)throw deny();
  const {rows:[old]}=await c.query("SELECT proof_digest,voucher_digest,deadline FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[t.jobId]);
  if(!old||old.proof_digest!==observed.proofDigest||old.voucher_digest!==observed.voucherDigest||Number(old.deadline)!==observed.deadline)throw deny();
  const tableCount=await activateFrozenGenerationSchema(c);
  await c.query("COMMIT");
  return {...closed,status:"generation_schema_exact_job_activated",jobId:t.jobId,tableCount};
 }catch{if(c)await c.query("ROLLBACK").catch(()=>{});return {...closed,status:"generation_schema_activation_blocked"};}finally{c?.release();}
}
