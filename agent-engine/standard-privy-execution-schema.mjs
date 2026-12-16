import {readFile} from "node:fs/promises";
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED","STANDARD_PRIVY_CONSENT_UI_ENABLED","STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED","STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED"];
const overlap=["router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals"];
const prerequisites=[["standard_privy_wallet_reviews","guard_privy_wallet_review"],["router_intents","guard_privy_review_voucher"],["privy_production_consents","guard_privy_production_consent"]];
const installed=[["privy_execution_attempts","guard_privy_execution_attempt"],["privy_execution_hashes","guard_privy_execution_hash"],["privy_execution_receipts","guard_privy_execution_receipt"],["jobs","guard_privy_execution_job"],...overlap.map(t=>[t,"guard_privy_execution_overlap"])];
const v2Guards=[["privy_voucher_reservations","guard_privy_voucher_reservation"],["privy_execution_attempts","guard_privy_voucher_reserved_attempt"],["jobs","guard_privy_voucher_job"],["privy_production_consents","guard_privy_consent_generation"],...overlap.map(t=>[t,"guard_privy_voucher_overlap"])];
async function verify(c,expected){
 const {rows}=await c.query("SELECT r.relname AS table_name,t.tgname AS trigger_name,t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='nevo_robinhood' AND NOT t.tgisinternal");
 if(expected.some(([table,trigger])=>!rows.some(r=>r.table_name===table&&r.trigger_name===trigger&&["O","A"].includes(r.enabled))))throw Error("Required execution guards missing");
}
// Additive migration only, no attempt creation or execution authority.
// Preserve the entire existing confirmed ledger, including multiplicity.
export async function installPrivyExecutionSchema({pool,provider,env=process.env}){
 if(env.STANDARD_PRIVY_EXECUTION_SCHEMA_ENABLED!=="true"||!["privy-execution-journal-v1","privy-execution-journal-v2"].includes(env.STANDARD_PRIVY_EXECUTION_SCHEMA_ACK)||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.STANDARD_PRIVY_CONSENT_RENEWAL_ENABLED==="true"||flags.some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)throw Error("Execution schema disabled");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong migration chain");
 const v2=env.STANDARD_PRIVY_EXECUTION_SCHEMA_ACK==="privy-execution-journal-v2";
 const handoff=env.STANDARD_PRIVY_HANDOFF_SCHEMA_ENABLED==="true";
 if(handoff&&(!v2||env.STANDARD_PRIVY_HANDOFF_SCHEMA_ACK!=="encrypted-voucher-schema-v1"||["STANDARD_PRIVY_HANDOFF_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED","STANDARD_PRIVY_ACCOUNTING_ENABLED"].some(k=>env[k]==="true")))throw Error("Handoff schema disabled");
 const sql=await readFile(new URL("./privy-execution-journal.sql",import.meta.url),"utf8"),c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='25s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["verion-robinhood-schema"]);
 await c.query("LOCK TABLE "+["jobs","standard_privy_wallet_reviews","privy_production_consents","native_job_evidence",...overlap].map(t=>"nevo_robinhood."+t).join(",")+" IN SHARE ROW EXCLUSIVE MODE");
 await verify(c,prerequisites);
 const {rows:[activity]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.jobs WHERE status='approved') OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE status='reserved') OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE status IN ('prepared','signed','submitted','uncertain')) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')) AS blocked");
 if(activity?.blocked!==false)throw Error("Unresolved settlement activity");
 const {rows:[aa]}=await c.query("SELECT to_regclass('nevo_robinhood.agent_aa_attempts') IS NOT NULL AS present");
 if(typeof aa?.present!=="boolean")throw Error("AA schema unknown");
 if(aa.present){await c.query("LOCK TABLE nevo_robinhood.agent_aa_attempts IN SHARE ROW EXCLUSIVE MODE");const {rows:[a]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_attempts) AS blocked");if(a?.blocked!==false)throw Error("AA activity requires review");}
 const {rows:[state]}=await c.query("SELECT to_regclass('nevo_robinhood.privy_execution_attempts') IS NOT NULL AS attempts,to_regclass('nevo_robinhood.privy_execution_hashes') IS NOT NULL AS hashes,to_regclass('nevo_robinhood.privy_execution_receipts') IS NOT NULL AS receipts");
 if(!state||Object.values(state).some(x=>typeof x!=="boolean")||new Set(Object.values(state)).size!==1)throw Error("Partial execution schema");
 if(state.attempts){await c.query("LOCK TABLE nevo_robinhood.privy_execution_attempts,nevo_robinhood.privy_execution_hashes,nevo_robinhood.privy_execution_receipts IN SHARE ROW EXCLUSIVE MODE");}
 await c.query("CREATE TEMP TABLE privy_ledger_before ON COMMIT DROP AS SELECT * FROM nevo_robinhood.confirmed_job_payments");
 if(!state.attempts)await c.query(sql);
 await verify(c,[...prerequisites,...installed]);
 let upgraded=false;
 if(v2){
 if(!state.attempts)throw Error("Install v1 execution schema first");
 const {rows:[version]}=await c.query("SELECT to_regclass('nevo_robinhood.privy_voucher_reservations') IS NOT NULL AS vouchers,to_regclass('nevo_robinhood.privy_consent_generation_time_unique') IS NOT NULL AS generations");
 if(typeof version?.vouchers!=="boolean"||typeof version?.generations!=="boolean"||version.vouchers!==version.generations)throw Error("Partial v2 schema");
 await c.query("CREATE TEMP TABLE privy_consents_before ON COMMIT DROP AS SELECT * FROM nevo_robinhood.privy_production_consents");
 if(!version.vouchers){
 const {rows:[active]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts) OR EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_hashes) OR EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_receipts) AS blocked");
 if(active?.blocked!==false)throw Error("Existing execution journal requires manual review before v2");
 await c.query(await readFile(new URL("./privy-voucher-reservations.sql",import.meta.url),"utf8"));
 await c.query(await readFile(new URL("./privy-consent-generations.sql",import.meta.url),"utf8"));
 upgraded=true;
 }else await c.query("LOCK TABLE nevo_robinhood.privy_voucher_reservations IN SHARE ROW EXCLUSIVE MODE");
 await verify(c,[...prerequisites,...installed,...v2Guards]);
 const {rows:[constraints]}=await c.query("SELECT count(*)::int AS count FROM pg_constraint WHERE connamespace='nevo_robinhood'::regnamespace AND ((conrelid='nevo_robinhood.privy_execution_attempts'::regclass AND conname='privy_attempt_consent_generation_fk' AND contype='f' AND convalidated) OR (conrelid='nevo_robinhood.privy_voucher_reservations'::regclass AND conname='privy_voucher_consent_generation_fk' AND contype='f' AND convalidated))");
 if(constraints?.count!==2)throw Error("Consent generation constraints missing");
 if(handoff){
 const {rows:[h]}=await c.query("SELECT to_regclass('nevo_robinhood.privy_voucher_handoffs') IS NOT NULL AS present");
 if(h?.present===false)await c.query(await readFile(new URL("./privy-voucher-handoffs.sql",import.meta.url),"utf8"));
 else if(h?.present===true)await c.query("LOCK TABLE nevo_robinhood.privy_voucher_handoffs IN SHARE ROW EXCLUSIVE MODE");
 else throw Error("Handoff schema unknown");
 await verify(c,[["privy_voucher_handoffs","guard_privy_voucher_handoff"]]);
 }
 const {rows:[proofs]}=await c.query("SELECT EXISTS((SELECT * FROM privy_consents_before EXCEPT ALL SELECT * FROM nevo_robinhood.privy_production_consents) UNION ALL (SELECT * FROM nevo_robinhood.privy_production_consents EXCEPT ALL SELECT * FROM privy_consents_before)) AS changed");
 if(proofs?.changed!==false)throw Error("Existing consent evidence changed");
 }

 const {rows:[check]}=await c.query("SELECT EXISTS((SELECT * FROM privy_ledger_before EXCEPT ALL SELECT * FROM nevo_robinhood.confirmed_job_payments) UNION ALL (SELECT * FROM nevo_robinhood.confirmed_job_payments EXCEPT ALL SELECT * FROM privy_ledger_before)) AS changed");
 if(check?.changed!==false)throw Error("Existing payment ledger changed");
 const {rows:[counts]}=await c.query("SELECT (SELECT count(*)::int FROM nevo_robinhood.privy_execution_attempts) AS attempts,(SELECT count(*)::int FROM nevo_robinhood.privy_execution_hashes) AS hashes,(SELECT count(*)::int FROM nevo_robinhood.privy_execution_receipts) AS receipts");
 if(!state.attempts&&Object.values(counts).some(x=>x!==0))throw Error("Unexpected execution rows");
 await c.query("COMMIT");
 return {status:v2?(upgraded?"execution_schema_v2_applied":"execution_schema_v2_already_applied"):(state.attempts?"already_applied":"execution_schema_applied"),ledgerPreserved:true,...(v2?{consentsPreserved:true}:{}),...(handoff?{handoffSchemaInstalled:true}:{}),counts,paymentAuthorized:false,broadcast:false,executionReady:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
