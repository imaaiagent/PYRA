import {createHash} from "node:crypto";
// Production inspection only. No schema installation, writes, signing or broadcast.
const required=["jobs","native_job_evidence","payment_intents","router_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","privy_production_consents","privy_voucher_reservations","privy_execution_attempts","privy_execution_receipts","standard_privy_wallet_reviews","revenue_receipts","confirmed_job_payments"];
const feeTables=["protocol_fee_wallet_reviews","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_receipt_links","protocol_fee_outcomes"];
const closed={paymentAuthorized:false,broadcast:false,productionActivated:false,migrationApplied:false};
export async function inspectProductionFeeSchema({pool,env=process.env}={}){
 if(!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)throw Error("Database target mismatch");
 const c=await pool.connect();
 try{
 await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 await c.query("SET LOCAL statement_timeout='10s'; SET LOCAL idle_in_transaction_session_timeout='20s'");
 const {rows}=await c.query("SELECT relname FROM pg_class WHERE relnamespace=to_regnamespace('nevo_robinhood') AND relkind IN ('r','p','v')");
 const present=new Set(rows.map(r=>r.relname)),missing=required.filter(t=>!present.has(t)),existingFeeTables=feeTables.filter(t=>present.has(t));
 const checks={paused:env.SETTLEMENT_PAUSED==="true",readonlyCredentialScope:env.STANDARD_PRIVY_CREDENTIAL_SCOPE==="read_only",feeBroadcastDisabled:env.VERION_PROTOCOL_FEE_BROADCAST_ENABLED!=="true",feeReservationDisabled:env.VERION_PROTOCOL_FEE_RESERVATION_ENABLED!=="true",feeAccountingDisabled:env.VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED!=="true"};
 let ledgerCount=null,ledgerDigest=null,unresolved=null;
 if(!missing.length){
 const {rows:[r]}=await c.query("SELECT (SELECT count(*)::text FROM nevo_robinhood.confirmed_job_payments) AS ledger_count, EXISTS(SELECT 1 FROM nevo_robinhood.jobs WHERE status='approved') OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE status='reserved') OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE status IN ('prepared','signed','submitted','uncertain')) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')) AS unresolved");
 ledgerCount=r.ledger_count;unresolved=r.unresolved;
 const {rows:ledger}=await c.query("SELECT job_id::text,tx_hash,extract(epoch from created_at)::text AS created_epoch FROM nevo_robinhood.confirmed_job_payments ORDER BY job_id,tx_hash,created_at");
 ledgerDigest=createHash("sha256").update(JSON.stringify(ledger)).digest("hex");
 }
 const {rows:[v]}=await c.query("SELECT CASE WHEN to_regclass('nevo_robinhood.confirmed_job_payments') IS NULL THEN NULL ELSE pg_get_viewdef(to_regclass('nevo_robinhood.confirmed_job_payments'),true) END AS definition");
 const view=v.definition||"";
 const legacyBranches=["payment_intents","local_settlement_attempts","router_intents","privy_execution_receipts"].every(t=>view.includes(t));
 await c.query("ROLLBACK");
 return {...closed,status:"production_schema_observed",missing,existingFeeTables,checks,ledgerCount,ledgerDigest,unresolved,legacyBranches,feeBranchPresent:view.includes("protocol_fee_outcomes"),requiresMaintenanceApproval:true};
 }catch{await c.query("ROLLBACK").catch(()=>{});return {...closed,status:"production_schema_inspection_blocked"};}finally{c.release();}
}
