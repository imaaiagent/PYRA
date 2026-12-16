import {readFile} from "node:fs/promises";
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED"];
const tables=["standard_gas_wallets","standard_job_consents","standard_gas_receipts","standard_budgets","standard_budget_reservations","standard_budget_revocations"];
const prerequisites=["jobs","payment_intents","local_settlement_attempts","router_intents","router_relay_attempts","native_settlement_reservations","settlement_reservations","signer_provision_requests"];
const triggers=[["standard_gas_wallets","guard_standard_gas_wallet"],["standard_job_consents","guard_standard_job_consent"],["standard_job_consents","guard_standard_budget_consent"],["standard_gas_receipts","guard_standard_gas_receipt"],["standard_budgets","guard_budget_immutable"],["standard_budget_reservations","guard_budget_immutable"],["standard_budget_reservations","guard_standard_budget_reservation"],["standard_budget_revocations","guard_budget_immutable"],["standard_budget_revocations","guard_budget_revocation_insert"],["router_intents","guard_standard_router_consent"],["router_intents","guard_standard_budget_voucher"]];
function gate(env){
 if(env.STANDARD_SCHEMA_MIGRATION_ENABLED!=="true"||env.STANDARD_SCHEMA_MIGRATION_ACK!=="standard-agent-schema-v1"||env.SETTLEMENT_PAUSED!=="true"||!env.ROBINHOOD_DATABASE_URL||env.STANDARD_AGENT_LOCAL_TEST==="true"||flags.some(k=>env[k]==="true"))throw Error("Standard migration disabled or execution not paused");
}
async function present(c,names){
 const {rows}=await c.query("SELECT t.name,to_regclass('nevo_robinhood.'||t.name) IS NOT NULL AS present FROM unnest($1::text[]) AS t(name)",[names]);
 return names.filter(n=>rows.some(r=>r.name===n&&r.present===true));
}
async function verify(c){
 if((await present(c,tables)).length!==tables.length)throw Error("Standard schema incomplete");
 const {rows}=await c.query("SELECT r.relname AS table_name,t.tgname AS trigger_name,t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='nevo_robinhood' AND NOT t.tgisinternal");
 if(triggers.some(([table,trigger])=>!rows.some(r=>r.table_name===table&&r.trigger_name===trigger&&["O","A"].includes(r.enabled))))throw Error("Standard schema guards incomplete");
 const {rows:[col]}=await c.query("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='nevo_robinhood' AND table_name='standard_job_consents' AND column_name='budget_id') AS present");
 if(col?.present!==true)throw Error("Standard budget link missing");
}
export async function applyStandardSchema({pool,provider,env=process.env}){
 gate(env);
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong migration chain");
 const sql=await readFile(new URL("./standard-gas-wallets.sql",import.meta.url),"utf8");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='25s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["verion-robinhood-schema"]);
 if((await present(c,prerequisites)).length!==prerequisites.length)throw Error("Existing Robinhood schema incomplete");
 const existing=await present(c,tables);
 if(existing.length===tables.length){
  await verify(c);await c.query("COMMIT");
  return {status:"already_applied",tables:tables.length,paymentAuthorized:false,broadcast:false};
 }
 if(existing.length!==0)throw Error("Partial standard schema requires review");
 // Serialize against existing payment writers for the short DDL transaction.
 // Fail on lock contention instead of holding an open deployment indefinitely.
 await c.query("LOCK TABLE nevo_robinhood.jobs,nevo_robinhood.payment_intents,nevo_robinhood.local_settlement_attempts,nevo_robinhood.router_intents,nevo_robinhood.router_relay_attempts,nevo_robinhood.native_settlement_reservations,nevo_robinhood.settlement_reservations IN SHARE ROW EXCLUSIVE MODE");
 const {rows:[r]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE status IN ('prepared','signed','submitted','uncertain')) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')) OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE status='reserved') OR EXISTS(SELECT 1 FROM nevo_robinhood.jobs WHERE status='approved') AS blocked");
 if(r?.blocked!==false)throw Error("Unresolved settlement activity");
 const {rows:[aa]}=await c.query("SELECT to_regclass('nevo_robinhood.agent_aa_attempts') IS NOT NULL AS present");
 if(aa.present){await c.query("LOCK TABLE nevo_robinhood.agent_aa_attempts IN SHARE ROW EXCLUSIVE MODE");const {rows:[a]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_attempts) AS blocked");if(a?.blocked!==false)throw Error("AA attempts require review");}
 await c.query(sql);
 await verify(c);
 await c.query("COMMIT");
 return {status:"applied",tables:tables.length,paymentAuthorized:false,broadcast:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
