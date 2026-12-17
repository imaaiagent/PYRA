// Explicit schema-only installer. No startup import, owner signature,
// generation retirement, provider call, voucher, signing or broadcast.
import {readFileSync} from "node:fs";
const files=["review","cutover","authorization","attempt","handoff","receipt"];
const tables=["protocol_fee_successor_proposals","protocol_fee_generation_cutovers","protocol_fee_generation_authorizations","protocol_fee_generation_attempts","protocol_fee_generation_vouchers","protocol_fee_generation_hashes","protocol_fee_generation_outcomes"];
const legacy=["jobs","native_job_evidence","protocol_fee_wallet_reviews","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes","protocol_fee_receipt_links","confirmed_job_payments"];
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false,executionReady:false};
const deny=()=>Error("Generation schema installation blocked");
// Reuse the exact reviewed DDL. The individually runnable SQL files retain
// their original test-only database guards. Fail on unexpected wrappers.
export function generationSchemaStatements(){
 return files.map(name=>{
  const source=readFileSync(new URL("./protocol-fee-generation-"+name+".sql",import.meta.url),"utf8");
  const header=/^(?:--[^\n]*\n)*BEGIN;\nDO (\$guard\$|\$\$) BEGIN\n[\s\S]*?\nEND \1;\nSELECT pg_advisory_xact_lock\(4663,8135\);\n/;
  const match=source.match(header);
  if(!match||!match[0].includes("verion_coordination_test")||!source.endsWith("COMMIT;\n"))throw deny();
  return source.slice(match[0].length,-"COMMIT;\n".length);
 });
}
const freeze=String.raw`CREATE OR REPLACE FUNCTION nevo_robinhood.freeze_generation_schema_only() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 RAISE EXCEPTION 'Generation schema installed but activation is disabled';
END; $guard$;`;
export async function installGenerationSchemaOnly({pool,env={},mode="plan"}={}){
 let c;
 try{
  const statements=generationSchemaStatements();
  if(mode==="plan")return {...closed,status:"generation_schema_plan",tables:[...tables],schemaOnly:true};
  if(!["fixture","production_schema_only"].includes(mode))throw deny();
  const fixture=mode==="fixture";
  const url=fixture?env.VERION_COORDINATION_TEST_DATABASE_URL:env.ROBINHOOD_DATABASE_URL;
  const u=new URL(url);
  if(!url||pool?.options?.connectionString!==url||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false")throw deny();
  const flags=["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","VERION_PROTOCOL_FEE_VERIFIER_ENABLED","VERION_GENERATION_EXECUTION_ENABLED"];
  if(flags.some(k=>env[k]==="true")||env.VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED==="true"||env.VERION_GENERATION_WORKER_ENABLED==="true"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED==="true")throw deny();
  if(fixture){
   if(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||!["127.0.0.1","localhost"].includes(u.hostname)||u.pathname!=="/verion_coordination_test")throw deny();
  }else{
   if(env.VERION_GENERATION_SCHEMA_RELEASE!=="schema-only-v1"||env.VERION_GENERATION_SCHEMA_INSTALL_ENABLED!=="true"||env.RAILWAY_SERVICE_NAME!=="nevocops-payment-worker"||env.NODE_ENV==="test"||u.hostname!=="postgres-f-so.railway.internal"||u.pathname!=="/railway")throw deny();
  }
  c=await pool.connect();
  await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows:[db]}=await c.query("SELECT current_database() AS name");
  if(db?.name!==(fixture?"verion_coordination_test":"railway"))throw deny();
  for(const table of legacy){
   const {rows:[p]}=await c.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+table]);
   if(p?.present!==true)throw deny();
  }
  // Production install only on an empty successor journal. Never silently
  // migrate or freeze an existing active/ambiguous generation.
  if(!fixture)for(const table of tables){
   const {rows:[p]}=await c.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+table]);
   if(typeof p?.present!=="boolean")throw deny();
   if(p.present){
    const {rows:[n]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+") AS populated");
    if(n?.populated!==false)throw deny();
   }
  }
  for(const sql of statements)await c.query(sql);
  // Upgrade only the existing job guard and payment view functions. The
  // legacy journals and their other triggers are not recreated or rewritten.
  const guardSource=readFileSync(new URL("./protocol-fee-execution-journal.sql",import.meta.url),"utf8");
  const viewSource=readFileSync(new URL("./protocol-fee-accounting.sql",import.meta.url),"utf8");
  const jobGuard=guardSource.match(/CREATE OR REPLACE FUNCTION nevo_robinhood\.guard_protocol_fee_job\(\)[\s\S]*?END; \$guard\$;/)?.[0];
  const paymentView=viewSource.match(/CREATE OR REPLACE FUNCTION nevo_robinhood\.refresh_protocol_fee_payment_view\(\)[\s\S]*?END; \$view\$;/)?.[0];
  if(!jobGuard||!paymentView||!jobGuard.includes("protocol_fee_generation_outcomes")||!paymentView.includes("protocol_fee_generation_outcomes"))throw deny();
  await c.query(jobGuard);await c.query(paymentView);
  await c.query("SELECT nevo_robinhood.refresh_protocol_fee_payment_view()");
  // The installation intentionally leaves every successor write disabled.
  // No privileges are granted to application or worker roles. A separately
  // reviewed activation migration is needed to remove this fence.
  await c.query(freeze);
  for(const table of tables){
   await c.query("REVOKE ALL ON nevo_robinhood."+table+" FROM PUBLIC");
   await c.query("DROP TRIGGER IF EXISTS a00_generation_schema_only ON nevo_robinhood."+table);
   await c.query("CREATE TRIGGER a00_generation_schema_only BEFORE INSERT ON nevo_robinhood."+table+" FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.freeze_generation_schema_only()");
   await c.query("ALTER TABLE nevo_robinhood."+table+" ENABLE ALWAYS TRIGGER a00_generation_schema_only");
  }
  await c.query("REVOKE ALL ON nevo_robinhood.protocol_fee_generation_review FROM PUBLIC");
  const {rows:[n]}=await c.query("SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace s ON s.oid=r.relnamespace WHERE s.nspname='nevo_robinhood' AND r.relname=ANY($1::text[]) AND t.tgname='a00_generation_schema_only' AND t.tgenabled='A'",[tables]);
  if(n?.n!==tables.length)throw deny();
  await c.query("COMMIT");
  return {...closed,status:"generation_schema_installed_frozen",schemaOnly:true,tableCount:tables.length};
 }catch{if(c)await c.query("ROLLBACK").catch(()=>{});return {...closed,status:"generation_schema_install_blocked",schemaOnly:true};}finally{c?.release();}
}

 // Payment-worker entrypoint. A disabled release must not touch RPC or DB.
 export async function runGenerationSchemaRelease({pool,provider,env={}}={}){
  const disabled={...closed,status:"generation_schema_release_disabled",schemaOnly:true};
  const blocked={...closed,status:"generation_schema_install_blocked",schemaOnly:true};
  if(env.VERION_GENERATION_SCHEMA_INSTALL_ENABLED!=="true")return disabled;
  if(env.VERION_GENERATION_SCHEMA_RELEASE!=="schema-only-v1"||env.RAILWAY_SERVICE_NAME!=="nevocops-payment-worker"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_GENERATION_EXECUTION_ENABLED==="true")return blocked;
  try{
   if((await provider.getNetwork()).chainId!==4663n)return blocked;
   return await installGenerationSchemaOnly({pool,env,mode:"production_schema_only"});
  }catch{return blocked;}
 }
