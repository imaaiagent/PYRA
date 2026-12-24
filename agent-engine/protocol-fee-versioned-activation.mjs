// Exact-job schema activation only. No authorization, signer, voucher or
// transaction. Production execution and browser intake remain independently
// disabled throughout this release.
import {readFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {generationWorkerGate,assertGenerationNoExecution} from "./protocol-fee-generation-live-scope.mjs";
import {inspectVersionedFrozenSchema} from "./protocol-fee-versioned-schema.mjs";
import {versionedSchemaActive} from "./protocol-fee-versioned-live-gate.mjs";
import {readExpiredVersionedScope} from "./protocol-fee-versioned-scope.mjs";
import {verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const tables=["protocol_fee_authorization_versions","protocol_fee_versioned_vouchers","protocol_fee_versioned_attempts","protocol_fee_versioned_hashes","protocol_fee_versioned_outcomes"];
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false,authorizationAvailable:false,executionReady:false};
const deny=()=>Error("Versioned schema activation blocked");
const disabled=["VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED","VERION_GENERATION_READINESS_ENABLED","VERION_VERSIONED_WORKER_ENABLED","VERION_VERSIONED_AUTHORIZATION_ENABLED","VERION_VERSIONED_SCHEMA_INSTALL_ENABLED","VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","VERION_PROTOCOL_FEE_VERIFIER_ENABLED","STANDARD_SCHEMA_MIGRATION_ENABLED","STANDARD_PRIVY_ACCOUNTING_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED"];
export function versionedActivationConfigured({pool,env={}}={}){
 return env.NODE_ENV!=="test"&&env.VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED==="true"&&env.VERION_VERSIONED_SCHEMA_ACTIVATE_ACK==="versioned-exact-job-schema-v1"&&env.VERION_VERSIONED_WORKER_READINESS_ACK==="both-roles-reviewed-v1"&&env.VERION_VERSIONED_EXECUTION_RELEASE==="versioned-exact-job-v1"&&env.VERION_VERSIONED_SCHEMA_INSTALL_ENABLED==="false"&&env.VERION_GENERATION_WORKER_ENABLED==="false"&&env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED==="false"&&env.VERION_VERSIONED_WORKER_ENABLED==="false"&&env.VERION_VERSIONED_AUTHORIZATION_ENABLED==="false"&&disabled.every(k=>env[k]!=="true")&&generationWorkerGate({pool,role:"payment",env:{...env,VERION_GENERATION_WORKER_ENABLED:"true"}});
}
async function historical(client){
 const out={};
 for(const table of ["protocol_fee_reservations","protocol_fee_wallet_reviews","protocol_fee_successor_proposals","protocol_fee_generation_cutovers","protocol_fee_generation_authorizations","protocol_fee_generation_vouchers"]){
  const {rows}=await client.query("SELECT to_jsonb(t) AS row FROM nevo_robinhood."+table+" t WHERE job_id=$1",[t.jobId]);if(rows.length!==1)throw deny();out[table]=rows[0];
 }
 return out;
}
// Reuse the already tested accounting functions, extending their fixture
// clause only for the exact pilot. No replacement of historical ledger rows.
async function installVersionedAccountingFunctions(client){
 const j=readFileSync(new URL("./protocol-fee-execution-journal.sql",import.meta.url),"utf8").match(/CREATE OR REPLACE FUNCTION nevo_robinhood\.guard_protocol_fee_job\(\)[\s\S]*?END; \$guard\$;/)?.[0];
 const v=readFileSync(new URL("./protocol-fee-accounting.sql",import.meta.url),"utf8").match(/CREATE OR REPLACE FUNCTION nevo_robinhood\.refresh_protocol_fee_payment_view\(\)[\s\S]*?END; \$view\$;/)?.[0];
 const condition="current_database()='verion_coordination_test'";
 if(!j||!v||!j.includes(condition)||!v.includes(condition)||!j.includes("protocol_fee_versioned_outcomes")||!v.includes("protocol_fee_versioned_outcomes")||!/^[0-9a-f-]{36}$/.test(t.jobId))throw deny();
 const jobGuard=j.replace(condition,"("+condition+" OR (current_database()='railway' AND OLD.id='"+t.jobId+"'::uuid AND to_regprocedure('nevo_robinhood.guard_versioned_exact_job()') IS NOT NULL))");
 const paymentView=v.replace(condition,"("+condition+" OR (current_database()='railway' AND to_regprocedure('nevo_robinhood.guard_versioned_exact_job()') IS NOT NULL))").replace("WHERE o.status='confirmed' AND j.status='completed'\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.router_intents p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_outcomes p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_outcomes p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)","WHERE o.status='confirmed' AND j.status='completed' AND o.job_id='"+t.jobId+"'::uuid\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.router_intents p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_outcomes p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)\n AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_outcomes p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)");
 if(!paymentView.includes("AND o.job_id='"+t.jobId+"'::uuid"))throw deny();
 await client.query(jobGuard);await client.query(paymentView);await client.query("SELECT nevo_robinhood.refresh_protocol_fee_payment_view()");
}
// Internal transaction primitive. Never drop a freeze without replacing it
// with an ALWAYS exact-job scope trigger. No data mutations.
async function activateUnderLock(client){
 if((await inspectVersionedFrozenSchema(client)).status!=="versioned_schema_frozen")throw deny();
 const before=await historical(client);
 await client.query("CREATE FUNCTION nevo_robinhood.guard_versioned_exact_job() RETURNS trigger LANGUAGE plpgsql AS $scope$ BEGIN IF NEW.job_id IS DISTINCT FROM '"+t.jobId+"'::uuid THEN RAISE EXCEPTION 'Versioned release restricted to exact pilot job'; END IF; RETURN NEW; END; $scope$;");
 for(const table of tables){
  await client.query("CREATE TRIGGER a00_versioned_exact_job BEFORE INSERT ON nevo_robinhood."+table+" FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_versioned_exact_job()");
  await client.query("ALTER TABLE nevo_robinhood."+table+" ENABLE ALWAYS TRIGGER a00_versioned_exact_job");
  await client.query("DROP TRIGGER a00_versioned_schema_frozen ON nevo_robinhood."+table);
 }
 await installVersionedAccountingFunctions(client);
 if(!await versionedSchemaActive(client)||!isDeepStrictEqual(before,await historical(client)))throw deny();
 for(const table of tables){const {rows:[r]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+") AS populated");if(r?.populated!==false)throw deny();}
 return tables.length;
}
export async function activateVersionedSchemaFixture({client,env={}}={}){
 if(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false")throw deny();
 const {rows:[db]}=await client.query("SELECT current_database() AS name");if(db?.name!=="verion_coordination_test")throw deny();
 await client.query("SELECT pg_advisory_xact_lock(4663,8135)");await assertGenerationNoExecution(client);
 return {...closed,status:"versioned_schema_activated_fixture",tableCount:await activateUnderLock(client)};
}
export async function runVersionedSchemaActivation({pool,provider,env={},readiness,clock=Date.now}={}){
 if(!versionedActivationConfigured({pool,env}))return {...closed,status:"versioned_schema_activation_disabled"};
 let c,stage="readiness";
 try{
  if(readiness?.status!=="versioned_readiness_observed"||readiness.role!=="payment"||readiness.jobId!==t.jobId||readiness.schemaStatus!=="versioned_schema_frozen"||readiness.previousExpiryConfirmed!==true||readiness.handoffKeyMatches!==true||readiness.providerSnapshotsMatch!==true||readiness.paymentAuthorized!==false||readiness.broadcast!==false||!Number.isSafeInteger(readiness.block))throw deny();
  stage="route";await verifyFeeRouteRelease(provider);
  c=await pool.connect();await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows:[job]}=await c.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[t.jobId]);if(job?.status!=="pending"||job.approval_signature!==null)throw deny();
  stage="expiry";const head=await provider.getBlock("latest"),ready=await provider.getBlock(readiness.block),now=Math.floor(clock()/1000);
  if(!head?.hash||!ready?.hash||!Number.isSafeInteger(now)||head.timestamp>now+5||now-head.timestamp>30||head.number<readiness.block||head.timestamp-ready.timestamp>45)throw deny();
  const prior=await readExpiredVersionedScope({client:c,provider,env,owner:env.ROUTER_TEST_OWNER,head});
  stage="activation";const tableCount=await activateUnderLock(c);
  if((await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(prior.confirmedBlock))?.hash!==prior.confirmedBlockHash||await provider.getTransactionCount(t.feeWalletAddress,"latest")!==0||await provider.getTransactionCount(t.feeWalletAddress,"pending")!==0)throw deny();
  await c.query("COMMIT");
  return {...closed,status:"versioned_schema_exact_job_activated",jobId:t.jobId,tableCount,historicalJournalPreserved:true};
 }catch{return {...closed,status:"versioned_schema_activation_blocked",stage};}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
