import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {JsonRpcProvider} from "ethers";
import {verifyLegacyQuarantine} from "./protocol-fee-legacy-quarantine.mjs";
const names=["protocol_fee_wallet_reviews","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_receipt_links","protocol_fee_outcomes"];
const overlap=["router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","privy_production_consents","privy_voucher_reservations","privy_execution_attempts","standard_job_consents","agent_aa_attempts"];
const required=["jobs","native_job_evidence","revenue_receipts",...overlap.slice(0,9),"privy_execution_receipts","standard_privy_wallet_reviews"];
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED"];
const sqlFiles=["protocol-fee-wallet-reviews.sql","protocol-fee-execution-journal.sql","protocol-fee-ledger.sql","protocol-fee-accounting.sql"];
const additionalFlags=["NATIVE_SETTLEMENT_RESERVATION_ENABLED","SETTLEMENT_CONSENT_STORAGE_PILOT_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","STANDARD_PRIVY_SCHEMA_MIGRATION_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED","STANDARD_PRIVY_ACCOUNTING_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED","STANDARD_PRIVY_CONSENT_RENEWAL_ENABLED"];
const closed={paymentAuthorized:false,broadcast:false,productionActivated:false,collectionEnabled:false};
// Explicit internal maintenance operation. Never imported by startup code.
// Operator assertions in a maintenance manifest are NOT independent proof of
// backup restoration, compatible deployment or all-service quiescence.
export async function feeMigrationSqlDigest(){
 const h=createHash("sha256");
 for(const file of sqlFiles){h.update(file+"\0");h.update(await readFile(new URL("./"+file,import.meta.url)));h.update("\0");}
 return h.digest("hex");
}
export async function validateProductionMigrationGate({pool,env={},approval,now=Date.now()}={}){
 const validHash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
 if(env.VERION_FEE_PRODUCTION_MIGRATION!=="explicit-maintenance-v1"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||[...flags,...additionalFlags].some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)throw Error("Production migration disabled");
 const url=new URL(env.ROBINHOOD_DATABASE_URL);
 if(url.hostname!=="postgres-f-so.railway.internal")throw Error("Unexpected production database");
 if(!approval||approval.action!=="install-fee-schema-only"||approval.databaseHost!==url.hostname||approval.databaseName!==decodeURIComponent(url.pathname.slice(1))||approval.backupRestoreReviewed!==true||approval.allSettlementServicesPaused!==true||approval.compatibleStartupDeployed!==true||!(/^[0-9a-f]{40}$/.test(approval.compatibleCommit||""))||approval.compatibleCommit!==env.RAILWAY_GIT_COMMIT_SHA||!(/^[0-9a-f-]{36}$/.test(approval.backupId||""))||!validHash(approval.ledgerDigest)||approval.sqlDigest!==await feeMigrationSqlDigest()||!Number.isSafeInteger(approval.expiresAt)||!Number.isSafeInteger(now)||approval.expiresAt<=now||approval.expiresAt-now>900000)throw Error("Maintenance manifest missing or expired");
 return true;
}
async function migrateFeeSchema({pool,env={},commitFixture=false,approval=null,production=false}){
 if(production){await validateProductionMigrationGate({pool,env,approval});}else{
 if(env.VERION_FEE_MIGRATION_REHEARSAL!=="isolated-ci-only"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)throw Error("Isolated migration rehearsal required");
 const url=new URL(env.ROBINHOOD_DATABASE_URL);
 if(!["127.0.0.1","localhost"].includes(url.hostname)||url.pathname!=="/verion_fee_ci")throw Error("Disposable local database required");
 if(commitFixture&&env.VERION_FEE_MIGRATION_COMMIT_FIXTURE!=="isolated-ci-only")throw Error("Commit fixture disabled");
 }
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='20s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["verion-robinhood-schema"]);
 const {rows}=await c.query("SELECT relname FROM pg_class WHERE relnamespace='nevo_robinhood'::regnamespace AND relkind IN ('r','p','v')");
 const present=new Set(rows.map(r=>r.relname));
 if(required.some(t=>!present.has(t))||!present.has("confirmed_job_payments")||names.some(t=>present.has(t)))throw Error("Missing prerequisites or partially installed fee schema");
 if(present.has("agent_aa_attempts")){await c.query("LOCK TABLE nevo_robinhood.agent_aa_attempts IN SHARE ROW EXCLUSIVE MODE");const {rows:[r]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_attempts) AS active");if(r.active)throw Error("AA ledger requires dedicated compatibility review");}
 await c.query("LOCK TABLE "+required.filter(t=>t!=="confirmed_job_payments").map(t=>"nevo_robinhood."+t).join(",")+" IN SHARE ROW EXCLUSIVE MODE");
 if(production){
 const extras=["privy_execution_hashes","privy_voucher_handoffs","router_relay_attempts","standard_job_consents","agent_aa_attempts"].filter(t=>present.has(t)&&!required.includes(t));
 if(extras.length)await c.query("LOCK TABLE "+extras.map(t=>"nevo_robinhood."+t).join(",")+" IN SHARE ROW EXCLUSIVE MODE");
 let quarantined=[];
 if(approval.legacyQuarantineJobIds!==undefined){
  if(!env.ROBINHOOD_RPC_URL)throw Error("Legacy quarantine RPC required");
  const provider=new JsonRpcProvider(env.ROBINHOOD_RPC_URL,undefined,{batchMaxCount:1});
  try{quarantined=(await verifyLegacyQuarantine({client:c,present,provider,approvedIds:approval.legacyQuarantineJobIds})).jobIds;}
  finally{provider.destroy();}
 }
 for(const t of ["privy_voucher_reservations","privy_execution_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","standard_job_consents","agent_aa_attempts","privy_voucher_handoffs","router_relay_attempts"].filter(t=>present.has(t))){
 const allowed=["privy_voucher_reservations","privy_voucher_handoffs"].includes(t)?quarantined:[];
 const {rows:[r]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+t+" a LEFT JOIN nevo_robinhood.jobs j ON j.id=a.job_id WHERE (j.id IS NULL OR j.status IS DISTINCT FROM 'completed') AND NOT(a.job_id=ANY($1::uuid[]))) AS blocked",[allowed]);
 if(r.blocked!==false)throw Error("Unresolved legacy journal requires review: "+t);
 }
 const {rows:[db]}=await c.query("SELECT current_database() AS name");
 if(db.name!==approval.databaseName)throw Error("Connected database mismatch");
 }
 const {rows:[activity]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.jobs WHERE status='approved') OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE status='reserved') OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE status IN ('prepared','signed','submitted','uncertain')) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')) AS blocked");
 if(activity.blocked!==false)throw Error("Unresolved settlement activity");
 await c.query("CREATE TEMP TABLE fee_ledger_before ON COMMIT DROP AS SELECT * FROM nevo_robinhood.confirmed_job_payments");
 if(production){
 const {rows:ledger}=await c.query("SELECT job_id::text,tx_hash,extract(epoch from created_at)::text AS created_epoch FROM fee_ledger_before ORDER BY job_id,tx_hash,created_at");
 const digest=createHash("sha256").update(JSON.stringify(ledger)).digest("hex");
 if(digest!==approval.ledgerDigest)throw Error("Historical ledger differs from approved snapshot");
 }
 for(const file of sqlFiles)await c.query(await readFile(new URL("./"+file,import.meta.url),"utf8"));
 const {rows:[diff]}=await c.query("SELECT EXISTS((SELECT * FROM fee_ledger_before EXCEPT ALL SELECT * FROM nevo_robinhood.confirmed_job_payments) UNION ALL (SELECT * FROM nevo_robinhood.confirmed_job_payments EXCEPT ALL SELECT * FROM fee_ledger_before)) AS changed");
 if(diff.changed!==false)throw Error("Existing confirmed ledger changed");
 const {rows:guards}=await c.query("SELECT r.relname AS tab,t.tgname AS name,t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid WHERE r.relnamespace='nevo_robinhood'::regnamespace AND NOT t.tgisinternal");
 const expected=[["jobs","guard_protocol_fee_job"],["protocol_fee_wallet_reviews","guard_fee_wallet_review"],["protocol_fee_reservations","guard_protocol_fee_reservation"],["protocol_fee_attempts","guard_protocol_fee_attempt"],["protocol_fee_hashes","guard_protocol_fee_hash"],["protocol_fee_outcomes","guard_protocol_fee_outcome"],["protocol_fee_receipt_links","guard_protocol_fee_receipt_link"],["revenue_receipts","guard_linked_protocol_revenue_receipt"],...overlap.filter(t=>present.has(t)).map(t=>[t,"guard_protocol_fee_overlap"])];
 if(expected.some(([tab,name])=>!guards.some(g=>g.tab===tab&&g.name===name&&["O","A"].includes(g.enabled))))throw Error("Missing fee guard");
 if(production){await validateProductionMigrationGate({pool,env,approval});await c.query("COMMIT");return {...closed,status:"fee_schema_installed_only",ledgerPreserved:true,guardsChecked:expected.length,migrationApplied:true};}
 if(commitFixture){await c.query("COMMIT");return {...closed,status:"fee_migration_fixture_committed",ledgerPreserved:true,guardsChecked:expected.length,rolledBack:false};}
 await c.query("ROLLBACK");
 const {rows:[r]}=await c.query("SELECT count(*)::int AS count FROM pg_class WHERE relnamespace='nevo_robinhood'::regnamespace AND relname=ANY($1::text[])",[names]);
 if(r.count!==0)throw Error("Rehearsal rollback verification failed");
 return {...closed,status:"fee_migration_rehearsed",ledgerPreserved:true,guardsChecked:expected.length,rolledBack:true};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}

export function rehearseProtocolFeeMigration(args){return migrateFeeSchema({...args,commitFixture:false});}
export function commitProtocolFeeMigrationFixture(args){return migrateFeeSchema({...args,commitFixture:true});}

// No CLI or production startup invocation is installed by this module.
export function installApprovedProtocolFeeSchema(args){return migrateFeeSchema({...args,production:true,commitFixture:false});}
