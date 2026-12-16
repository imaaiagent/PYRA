import {reviewJournaledPrivyReceipt} from "./standard-privy-journal-recovery.mjs";
const base={paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false,accountingUpdated:false};
// CI-only accounting rehearsal. Never import into a production worker.
// The receipt is recovered from immutable journal and RPC, not user input.
export async function rehearsePrivyAccounting({pool,provider,env={}}){
 if(env.STANDARD_PRIVY_ACCOUNTING_FIXTURE_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true")return {...base,status:"disabled"};
 // The GitHub runner connects through the published localhost port, but
 // inet_server_addr() inside the PostgreSQL Docker container is not loopback.
 // Pin the actual pg pool/client connection and CI database identity instead.
 const connection=env.ROBINHOOD_PRIVY_TEST_DATABASE_URL;
 if(process.env.GITHUB_ACTIONS!=="true"||!connection||connection!==process.env.ROBINHOOD_PRIVY_TEST_DATABASE_URL||pool?.options?.connectionString!==connection)return {...base,status:"disabled"};
 const url=new URL(connection);
 if(url.protocol!=="postgresql:"||url.hostname!=="127.0.0.1"||url.port!=="5432"||url.pathname!=="/verion_privy_ci"||url.username!=="verion"||url.search||url.hash)return {...base,status:"disabled"};
 const c=await pool.connect();
 try{
 const p=c.connectionParameters;
 if(p?.host!=="127.0.0.1"||Number(p.port)!==5432||p.database!=="verion_privy_ci"||p.user!=="verion")return {...base,status:"disabled"};
 const {rows:[db]}=await c.query("SELECT current_database() AS name, current_user AS username, session_user AS session_username");
 if(db.name!=="verion_privy_ci"||db.username!=="verion"||db.session_username!=="verion")return {...base,status:"disabled"};
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const r=await reviewJournaledPrivyReceipt({pool,provider,env});
 if(!["settlement_receipt_observed","reverted_receipt_observed"].includes(r.status)){
 await c.query("ROLLBACK");return {...base,status:r.status};
 }
 const {rows:[j]}=await c.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[r.jobId]);
 if(!j||!["pending","completed"].includes(j.status))throw Error("Job state mismatch");
 const {rows:[old]}=await c.query("SELECT * FROM nevo_robinhood.privy_execution_receipts WHERE job_id=$1",[r.jobId]);
 if(old){
 if(old.tx_hash!==r.txHash||old.status!==r.status||String(old.block_number)!==String(r.blockNumber)||old.block_hash!==r.blockHash||String(old.actual_fee_wei)!==r.actualFeeWei)throw Error("Receipt drift");
 }else{
 if(j.status!=="pending")throw Error("Missing accounting receipt");
 await c.query("INSERT INTO nevo_robinhood.privy_execution_receipts(job_id,tx_hash,status,block_number,block_hash,actual_fee_wei) VALUES($1,$2,$3,$4,$5,$6)",[r.jobId,r.txHash,r.status,r.blockNumber,r.blockHash,r.actualFeeWei]);
 }
 if(r.paymentConfirmed===true&&r.status==="settlement_receipt_observed"){
 if(j.status==="pending"){
 const updated=await c.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1 AND status='pending'",[r.jobId]);if(updated.rowCount!==1)throw Error("Job completion failed");
 }
 const {rows:[ledger]}=await c.query("SELECT count(*)::int AS count FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1 AND tx_hash=$2",[r.jobId,r.txHash]);
 if(ledger.count!==1)throw Error("Ledger mismatch");
 }else if(j.status!=="pending")throw Error("Reverted job cannot be complete");
 if((await provider.getBlock(r.blockNumber))?.hash!==r.blockHash)throw Error("Receipt block changed");
 await c.query("COMMIT");
 return {...base,status:old?"fixture_already_recorded":"fixture_accounting_recorded",accountingUpdated:!old,jobCompleted:r.paymentConfirmed===true,jobId:r.jobId,txHash:r.txHash};
 }catch{await c.query("ROLLBACK").catch(()=>{});return {...base,status:"fixture_accounting_blocked"};}finally{c.release();}
}
