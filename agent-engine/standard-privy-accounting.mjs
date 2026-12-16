import {reviewJournaledPrivyReceipt} from "./standard-privy-journal-recovery.mjs";
const base={paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false,accountingUpdated:false};
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED","STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED"];
// Accounting only. A confirmed exact-job receipt is reconstructed from
// immutable stored consent, reservation and attempt, and checked against
// canonical RPC transaction, fee and event data. Never signs or submits.
export async function reconcilePrivyAccounting({pool,provider,env=process.env}){
 if(env.STANDARD_PRIVY_ACCOUNTING_ENABLED!=="true"||env.STANDARD_PRIVY_ACCOUNTING_ACK!=="canonical-receipt-only-v1"||
 env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.STANDARD_PRIVY_JOURNAL_RECOVERY_ENABLED!=="true"||env.STANDARD_PRIVY_RECEIPT_REVIEW_ENABLED!=="true"||
 flags.some(k=>env[k]==="true")||!uuid(env.STANDARD_PRIVY_TEST_JOB_ID)||!/^0x[0-9a-f]{64}$/.test(env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST||"")||
 !env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)return {...base,status:"disabled"};
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='30s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[a]}=await c.query("SELECT proof_digest FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1",[env.STANDARD_PRIVY_TEST_JOB_ID]);
 if(!a){await c.query("ROLLBACK");return {...base,status:"no_attempt"};}
 if(a.proof_digest!==env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST)throw Error("Accounting proof mismatch");
 const r=await reviewJournaledPrivyReceipt({pool,provider,env});
 if(!["settlement_receipt_observed","reverted_receipt_observed"].includes(r.status)){await c.query("ROLLBACK");return {...base,status:r.status};}
 if(r.jobId!==env.STANDARD_PRIVY_TEST_JOB_ID)throw Error("Accounting job mismatch");
 const {rows:[j]}=await c.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[r.jobId]);
 if(!j||!["pending","completed"].includes(j.status))throw Error("Job state mismatch");
 const {rows:[old]}=await c.query("SELECT * FROM nevo_robinhood.privy_execution_receipts WHERE job_id=$1",[r.jobId]);
 if(old){
 if(old.tx_hash!==r.txHash||old.status!==r.status||String(old.block_number)!==String(r.blockNumber)||old.block_hash!==r.blockHash||String(old.actual_fee_wei)!==r.actualFeeWei)throw Error("Receipt drift");
 }else{
 if(j.status!=="pending")throw Error("Missing receipt");
 const insert=await c.query("INSERT INTO nevo_robinhood.privy_execution_receipts(job_id,tx_hash,status,block_number,block_hash,actual_fee_wei) VALUES($1,$2,$3,$4,$5,$6)",[r.jobId,r.txHash,r.status,r.blockNumber,r.blockHash,r.actualFeeWei]);
 if(insert.rowCount!==1)throw Error("Receipt persistence failed");
 }
 const success=r.paymentConfirmed===true&&r.status==="settlement_receipt_observed";
 if(success&&j.status==="pending"){
 const changed=await c.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1 AND status='pending'",[r.jobId]);if(changed.rowCount!==1)throw Error("Completion failed");
 }else if(!success&&j.status!=="pending")throw Error("Reverted job cannot complete");
 const {rows:[ledger]}=await c.query("SELECT count(*)::int AS count,count(*) FILTER(WHERE tx_hash=$2)::int AS matching FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1",[r.jobId,r.txHash]);
 if(ledger.count!==(success?1:0)||ledger.matching!==(success?1:0))throw Error("Ledger mismatch");
 if((await provider.getBlock(r.blockNumber))?.hash!==r.blockHash)throw Error("Receipt block changed");
 await c.query("COMMIT");
 return {...base,status:old?"accounting_already_recorded":"accounting_recorded",accountingUpdated:!old,jobCompleted:success,jobId:r.jobId,txHash:r.txHash};
 }catch{await c.query("ROLLBACK").catch(()=>{});return {...base,status:"accounting_blocked"};}finally{c.release();}
}
