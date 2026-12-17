// Candidate frozen migration. The reviewed SQL file remains test-only when
// executed directly. An explicitly gated schema-only release can install
// the same DDL frozen. No production authorization or activation.
import {readFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {Contract,id} from "ethers";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {assertGenerationNoExecution,assertGenerationSchemaReady,generationWorkerGate} from "./protocol-fee-generation-live-scope.mjs";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false,executionReady:false};
const tables=["protocol_fee_authorization_versions","protocol_fee_versioned_vouchers","protocol_fee_versioned_attempts","protocol_fee_versioned_hashes","protocol_fee_versioned_outcomes"];
const views=["protocol_fee_authorization_history","protocol_fee_current_authorization"];
const legacy=["protocol_fee_wallet_reviews","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes","protocol_fee_receipt_links","protocol_fee_successor_proposals","protocol_fee_generation_cutovers","protocol_fee_generation_authorizations","protocol_fee_generation_vouchers","protocol_fee_generation_attempts","protocol_fee_generation_hashes","protocol_fee_generation_outcomes"];
const deny=()=>Error("Versioned schema migration blocked");
export function versionedSchemaStatements(){
 const source=readFileSync(new URL("./protocol-fee-versioned-authorization.sql",import.meta.url),"utf8");
 const header=/^(?:--[^\n]*\n)*BEGIN;\nDO \$\$ BEGIN\n IF current_database\(\)<>'verion_coordination_test' THEN RAISE EXCEPTION 'Versioned authorization migration is test-only'; END IF;\nEND \$\$;\nSELECT pg_advisory_xact_lock\(4663,8135\);\n/;
 const m=source.match(header);if(!m||!source.endsWith("COMMIT;\n"))throw deny();
 return source.slice(m[0].length,-"COMMIT;\n".length);
}
export async function inspectVersionedFrozenSchema(client){
 const {rows}=await client.query("SELECT r.relname AS name, r.relkind AS kind, EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=r.oid AND t.tgname='a00_versioned_schema_frozen' AND t.tgenabled='A' AND t.tgtype=7 AND t.tgfoid=to_regprocedure('nevo_robinhood.freeze_versioned_schema()')) AS frozen FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='nevo_robinhood' AND r.relname=ANY($1::text[])",[[...tables,...views]]);
 if(rows.length===0)return {status:"versioned_schema_absent",tableCount:0};
 if(rows.length!==tables.length+views.length||!tables.every(name=>rows.some(r=>r.name===name&&r.kind==="r"&&r.frozen===true))||!views.every(name=>rows.some(r=>r.name===name&&r.kind==="v")))return {status:"versioned_schema_incomplete_or_unfrozen"};
 for(const table of tables){const {rows:[n]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+") AS populated");if(n?.populated!==false)return {status:"versioned_schema_not_empty"};}
 return {status:"versioned_schema_frozen",tableCount:tables.length};
}
async function snapshot(client,jobId){
 const out={};
 for(const table of legacy){
  const {rows:[p]}=await client.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+table]);if(p?.present!==true)throw deny();
  const {rows}=await client.query("SELECT to_jsonb(t) AS row FROM nevo_robinhood."+table+" t WHERE job_id=$1 ORDER BY to_jsonb(t)::text",[jobId]);out[table]=rows;
 }
 return out;
}
// Fixture wrapper retains its independent test-only boundary.
export async function installFrozenVersionedSchemaFixture({client,env={},jobId}={}){
 if(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_GENERATION_WORKER_ENABLED==="true"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED==="true")throw deny();
 const {rows:[db]}=await client.query("SELECT current_database() AS name");if(db?.name!=="verion_coordination_test")throw deny();
 await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 return installFrozenUnderLock(client,jobId);
}
// Private primitive, called only by the checked fixture and production release.
async function installFrozenUnderLock(client,jobId){
 const prior=await inspectVersionedFrozenSchema(client);
 if(prior.status==="versioned_schema_frozen")return {...closed,...prior,schemaOnly:true};
 if(prior.status!=="versioned_schema_absent")throw deny();
 const before=await snapshot(client,jobId);
 if(before.protocol_fee_generation_authorizations.length!==1||before.protocol_fee_generation_vouchers.length!==1||before.protocol_fee_generation_attempts.length||before.protocol_fee_generation_hashes.length||before.protocol_fee_generation_outcomes.length||before.protocol_fee_attempts.length||before.protocol_fee_hashes.length||before.protocol_fee_outcomes.length)throw deny();
 await client.query(versionedSchemaStatements());
 await client.query("CREATE FUNCTION nevo_robinhood.freeze_versioned_schema() RETURNS trigger LANGUAGE plpgsql AS $freeze$ BEGIN RAISE EXCEPTION 'Versioned schema is frozen'; END; $freeze$;");
 for(const table of tables){
  await client.query("CREATE TRIGGER a00_versioned_schema_frozen BEFORE INSERT ON nevo_robinhood."+table+" FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.freeze_versioned_schema()");
  await client.query("ALTER TABLE nevo_robinhood."+table+" ENABLE ALWAYS TRIGGER a00_versioned_schema_frozen");
 }
 const result=await inspectVersionedFrozenSchema(client);
 if(result.status!=="versioned_schema_frozen"||!isDeepStrictEqual(before,await snapshot(client,jobId)))throw deny();
 return {...closed,...result,schemaOnly:true};
}

const disabledFlags=["VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED","VERION_GENERATION_READINESS_ENABLED","VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED","VERION_VERSIONED_WORKER_ENABLED","VERION_VERSIONED_AUTHORIZATION_ENABLED","VERION_GENERATION_EXECUTION_ENABLED","STANDARD_SCHEMA_MIGRATION_ENABLED","STANDARD_PRIVY_ACCOUNTING_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED","VERION_PROTOCOL_FEE_VERIFIER_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","VERION_PROTOCOL_FEE_BASE_FEE_DRIFT_ENABLED","VERION_PROTOCOL_FEE_NATIVE_ESTIMATE_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED"];
export function versionedSchemaReleaseConfigured({pool,env={}}={}){
 try{
  if(env.NODE_ENV==="test"||env.VERION_VERSIONED_SCHEMA_INSTALL_ENABLED!=="true"||env.VERION_VERSIONED_SCHEMA_RELEASE!=="versioned-frozen-schema-v1"||env.VERION_VERSIONED_PREFLIGHT_ENABLED!=="true"||env.VERION_GENERATION_INCIDENT_ENABLED!=="true"||env.VERION_GENERATION_WORKER_ENABLED!=="false"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED!=="false"||disabledFlags.some(k=>env[k]==="true"))return false;
  return generationWorkerGate({pool,role:"payment",env:{...env,VERION_GENERATION_WORKER_ENABLED:"true"}});
 }catch{return false;}
}
// DDL only: prior consent is checked historically, never treated as live.
// No activation method, no signature issuance, and no raw journal in logs.
export async function runFrozenVersionedSchemaRelease({pool,provider,env={},preflight,clock=Date.now}={}){
 if(!versionedSchemaReleaseConfigured({pool,env}))return {...closed,status:"versioned_schema_release_disabled"};
 let c,stage="preflight";
 try{
  if(preflight?.status!=="reference_budget_covered"||preflight.jobId!==target.jobId||preflight.canonicalScopeVerified!==true||preflight.previousExpiryConfirmed!==true||preflight.referenceOnly!==true||preflight.paymentAuthorized!==false||preflight.broadcast!==false||preflight.authorizationAvailable!==false||!Number.isSafeInteger(preflight.block))throw deny();
  stage="chain";await verifyFeeRouteRelease(provider);
  c=await pool.connect();await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  stage="journal";await assertGenerationSchemaReady(c,env);await assertGenerationNoExecution(c);
  const {rows:[j]}=await c.query("SELECT status,approval_signature,payer_agent::text,worker_agent::text,reward_wei::text,result->>'digest' AS result_digest FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[target.jobId]);
  const {rows:[a]}=await c.query("SELECT a.*,p.deadline,p.epoch::text,p.proof_digest AS proposal_proof,p.voucher_digest AS proposal_voucher,c.successor_proof_digest,c.successor_voucher_digest,v.proof_digest AS stored_proof,v.voucher_digest AS stored_voucher FROM nevo_robinhood.protocol_fee_generation_authorizations a JOIN nevo_robinhood.protocol_fee_successor_proposals p USING(job_id) JOIN nevo_robinhood.protocol_fee_generation_cutovers c USING(job_id) JOIN nevo_robinhood.protocol_fee_generation_vouchers v USING(job_id) WHERE a.job_id=$1",[target.jobId]);
  if(j?.status!=="pending"||j.approval_signature!==null||j.payer_agent!==target.payerAgent||j.worker_agent!==target.workerAgent||j.reward_wei!==target.rewardWei||"0x"+j.result_digest!==target.evidenceDigest||a?.generation!==2||a.proof_digest!==a.proposal_proof||a.proof_digest!==a.successor_proof_digest||a.proof_digest!==a.stored_proof||a.voucher_digest!==a.proposal_voucher||a.voucher_digest!==a.successor_voucher_digest||a.voucher_digest!==a.stored_voucher)throw deny();
  const prior=verifyFeeOperatorPackage({pkg:a.package,owner:env.ROUTER_TEST_OWNER,now:Number(a.verified_at)}),deadline=Number(a.deadline);
  if(prior.jobId!==target.jobId||prior.proofDigest!==a.proof_digest||prior.voucherDigest!==a.voucher_digest||prior.deadline!==deadline||a.package.epoch!==a.epoch)throw deny();
  stage="expiry";
  const head=await provider.getBlock("latest"),confirmed=await provider.getBlock(head.number-11),preflightBlock=await provider.getBlock(preflight.block),router=new Contract(d.router,ROUTER_ABI,provider),wallet=target.feeWalletAddress,jobHash=id("VERION_JOB_V1:"+target.jobId);
  const now=Math.floor(clock()/1000);
  if(!head?.hash||!confirmed?.hash||!preflightBlock?.hash||!Number.isSafeInteger(now)||head.timestamp>now+5||now-head.timestamp>30||head.timestamp-preflightBlock.timestamp>45||head.number<preflight.block||confirmed.number!==head.number-11||confirmed.timestamp<=deadline||await router.settled(jobHash,{blockTag:head.number})!==false||await router.settled(jobHash,{blockTag:confirmed.number})!==false||await provider.getTransactionCount(wallet,head.number)!==0||await provider.getTransactionCount(wallet,confirmed.number)!==0||await provider.getTransactionCount(wallet,"pending")!==0)throw deny();
  stage="frozen_ddl";const result=await installFrozenUnderLock(c,target.jobId);
  stage="final_check";
  if((await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash||await provider.getTransactionCount(wallet,"latest")!==0||await provider.getTransactionCount(wallet,"pending")!==0||(await provider.getNetwork()).chainId!==4663n)throw deny();
  await c.query("COMMIT");
  return {...result,status:"versioned_schema_installed_frozen",historicalJournalPreserved:true,jobId:target.jobId};
 }catch{return {...closed,status:"versioned_schema_install_blocked",stage};}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
