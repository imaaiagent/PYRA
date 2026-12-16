import {readFile} from "node:fs/promises";
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
const guards=[["standard_privy_wallet_reviews","guard_privy_wallet_review"],["router_intents","guard_privy_review_voucher"],["privy_production_consents","guard_privy_production_consent"]];
async function verify(c,expected){
 const {rows}=await c.query("SELECT r.relname AS table_name,t.tgname AS trigger_name,t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='nevo_robinhood' AND NOT t.tgisinternal");
 if(expected.some(([table,trigger])=>!rows.some(r=>r.table_name===table&&r.trigger_name===trigger&&["O","A"].includes(r.enabled))))throw Error("Required Privy guards missing");
}
export async function installPrivyConsentSchema({pool,provider,env=process.env}){
 if(env.STANDARD_PRIVY_CONSENT_SCHEMA_ENABLED!=="true"||env.STANDARD_PRIVY_CONSENT_SCHEMA_ACK!=="privy-consent-evidence-v1"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_AGENT_LOCAL_TEST==="true"||flags.some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL)throw Error("Privy consent schema disabled");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong migration chain");
 const sql=await readFile(new URL("./privy-production-consents.sql",import.meta.url),"utf8"),c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='25s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["verion-robinhood-schema"]);
 await c.query("LOCK TABLE nevo_robinhood.jobs,nevo_robinhood.standard_privy_wallet_reviews,nevo_robinhood.router_intents,nevo_robinhood.payment_intents,nevo_robinhood.local_settlement_attempts,nevo_robinhood.native_job_evidence,nevo_robinhood.native_settlement_reservations,nevo_robinhood.settlement_reservations IN SHARE ROW EXCLUSIVE MODE");
 await verify(c,guards.slice(0,2));
 const {rows:[activity]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.jobs WHERE status='approved') OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE status='reserved') OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE status IN ('prepared','signed','submitted','uncertain')) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')) AS blocked");
 if(activity?.blocked!==false)throw Error("Unresolved settlement activity");
 const {rows:[aa]}=await c.query("SELECT to_regclass('nevo_robinhood.agent_aa_attempts') IS NOT NULL AS present");
 if(typeof aa?.present!=="boolean")throw Error("AA schema unknown");
 if(aa.present){await c.query("LOCK TABLE nevo_robinhood.agent_aa_attempts IN SHARE ROW EXCLUSIVE MODE");const {rows:[a]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_attempts) AS blocked");if(a?.blocked!==false)throw Error("AA activity requires review");}
 const {rows:[existing]}=await c.query("SELECT to_regclass('nevo_robinhood.privy_production_consents') IS NOT NULL AS present");
 if(typeof existing?.present!=="boolean")throw Error("Journal schema unknown");
 if(!existing.present)await c.query(sql);
 await verify(c,guards);
 await c.query("COMMIT");
 return {status:existing.present?"already_applied":"consent_schema_applied",paymentAuthorized:false,broadcast:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
