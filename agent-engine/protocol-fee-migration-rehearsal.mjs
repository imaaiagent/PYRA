import {readFile} from "node:fs/promises";
const names=["protocol_fee_wallet_reviews","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_receipt_links","protocol_fee_outcomes"];
const overlap=["router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","privy_production_consents","privy_voucher_reservations","privy_execution_attempts","standard_job_consents","agent_aa_attempts"];
const required=["jobs","native_job_evidence","revenue_receipts",...overlap.slice(0,9),"privy_execution_receipts","standard_privy_wallet_reviews"];
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED"];
const closed={paymentAuthorized:false,broadcast:false,productionActivated:false,collectionEnabled:false};
// Disposable database only. Commit path requires an additional CI fixture gate.
// Do not invoke against production: DDL takes table locks even when rolled back.
async function migrateFeeSchema({pool,env={},commitFixture=false}){
 if(env.VERION_FEE_MIGRATION_REHEARSAL!=="isolated-ci-only"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)throw Error("Isolated migration rehearsal required");
 const url=new URL(env.ROBINHOOD_DATABASE_URL);
 if(!["127.0.0.1","localhost"].includes(url.hostname)||url.pathname!=="/verion_fee_ci")throw Error("Disposable local database required");
 if(commitFixture&&env.VERION_FEE_MIGRATION_COMMIT_FIXTURE!=="isolated-ci-only")throw Error("Commit fixture disabled");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='20s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["verion-robinhood-schema"]);
 const {rows}=await c.query("SELECT relname FROM pg_class WHERE relnamespace='nevo_robinhood'::regnamespace AND relkind IN ('r','p','v')");
 const present=new Set(rows.map(r=>r.relname));
 if(required.some(t=>!present.has(t))||!present.has("confirmed_job_payments")||names.some(t=>present.has(t)))throw Error("Missing prerequisites or partially installed fee schema");
 if(present.has("agent_aa_attempts")){const {rows:[r]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_attempts) AS active");if(r.active)throw Error("AA ledger requires dedicated compatibility review");}
 await c.query("LOCK TABLE "+required.filter(t=>t!=="confirmed_job_payments").map(t=>"nevo_robinhood."+t).join(",")+" IN SHARE ROW EXCLUSIVE MODE");
 const {rows:[activity]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.jobs WHERE status='approved') OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE status='reserved') OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE status IN ('prepared','signed','submitted','uncertain')) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')) AS blocked");
 if(activity.blocked!==false)throw Error("Unresolved settlement activity");
 await c.query("CREATE TEMP TABLE fee_ledger_before ON COMMIT DROP AS SELECT * FROM nevo_robinhood.confirmed_job_payments");
 for(const file of ["protocol-fee-wallet-reviews.sql","protocol-fee-execution-journal.sql","protocol-fee-ledger.sql","protocol-fee-accounting.sql"])await c.query(await readFile(new URL("./"+file,import.meta.url),"utf8"));
 const {rows:[diff]}=await c.query("SELECT EXISTS((SELECT * FROM fee_ledger_before EXCEPT ALL SELECT * FROM nevo_robinhood.confirmed_job_payments) UNION ALL (SELECT * FROM nevo_robinhood.confirmed_job_payments EXCEPT ALL SELECT * FROM fee_ledger_before)) AS changed");
 if(diff.changed!==false)throw Error("Existing confirmed ledger changed");
 const {rows:guards}=await c.query("SELECT r.relname AS tab,t.tgname AS name,t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid WHERE r.relnamespace='nevo_robinhood'::regnamespace AND NOT t.tgisinternal");
 const expected=[["jobs","guard_protocol_fee_job"],["protocol_fee_wallet_reviews","guard_fee_wallet_review"],["protocol_fee_reservations","guard_protocol_fee_reservation"],["protocol_fee_attempts","guard_protocol_fee_attempt"],["protocol_fee_hashes","guard_protocol_fee_hash"],["protocol_fee_outcomes","guard_protocol_fee_outcome"],["protocol_fee_receipt_links","guard_protocol_fee_receipt_link"],["revenue_receipts","guard_linked_protocol_revenue_receipt"],...overlap.filter(t=>present.has(t)).map(t=>[t,"guard_protocol_fee_overlap"])];
 if(expected.some(([tab,name])=>!guards.some(g=>g.tab===tab&&g.name===name&&["O","A"].includes(g.enabled))))throw Error("Missing fee guard");
 if(commitFixture){await c.query("COMMIT");return {...closed,status:"fee_migration_fixture_committed",ledgerPreserved:true,guardsChecked:expected.length,rolledBack:false};}
 await c.query("ROLLBACK");
 const {rows:[r]}=await c.query("SELECT count(*)::int AS count FROM pg_class WHERE relnamespace='nevo_robinhood'::regnamespace AND relname=ANY($1::text[])",[names]);
 if(r.count!==0)throw Error("Rehearsal rollback verification failed");
 return {...closed,status:"fee_migration_rehearsed",ledgerPreserved:true,guardsChecked:expected.length,rolledBack:true};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}

export function rehearseProtocolFeeMigration(args){return migrateFeeSchema({...args,commitFixture:false});}
export function commitProtocolFeeMigrationFixture(args){return migrateFeeSchema({...args,commitFixture:true});}
