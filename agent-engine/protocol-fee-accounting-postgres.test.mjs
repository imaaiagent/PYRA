import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {persistReviewedFeeOutcome} from "./protocol-fee-accounting.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const h=n=>"0x"+n.repeat(32);
const reward="10000000000000",fee="20000000000",gas="10000000000000",max="20020000000000",wallet="0x"+"45".repeat(20);
const id=n=>"81000000-0000-4000-8000-"+String(n).padStart(12,"0");
const url=process.env.ROBINHOOD_DATABASE_URL;
const read=name=>readFile(new URL("./"+name,import.meta.url),"utf8");
async function seed(pool,n,byte){
 const jobId=id(n),digest="ab".repeat(32),proof=h(byte),voucher=h((Number.parseInt(byte,16)+1).toString(16).padStart(2,"0")),txHash=h((Number.parseInt(byte,16)+2).toString(16).padStart(2,"0"));
 const consent={jobId,payer:"41",worker:"42",gasWallet:wallet,rewardWei:reward,maxGasWei:gas,expiresAt:1300};
 const terms={feeWei:fee,maxTotalWei:max,feeBps:20,treasuryAddress:d.treasury,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash};
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result) VALUES($1,41,42,$2,$3,$4)",[jobId,reward,{type:"chain_snapshot"},{digest,paymentAuthorized:false}]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence) VALUES($1,'chain_snapshot',$2,$3)",[jobId,digest,{state:"evidence_verified",resultDigest:digest,taskType:"chain_snapshot",paymentAuthorized:false}]);
 await pool.query("INSERT INTO nevo_robinhood.protocol_fee_reservations(job_id,proof_digest,voucher_digest,evidence_digest,consent,fee_terms,owner_signature,epoch,gas_wallet,policy_digest,wallet_digest,reward_wei,fee_wei,max_gas_wei,max_total_wei,reserved_at,deadline) VALUES($1,$2,$3,$4,$5,$6,$7,3,$8,$9,$10,$11,$12,$13,$14,1000,1200)",[jobId,proof,voucher,"0x"+digest,consent,terms,"0x"+"66".repeat(65),wallet,h("33"),h("44"),reward,fee,gas,max]);
 await pool.query("INSERT INTO nevo_robinhood.protocol_fee_attempts(job_id,gas_wallet,nonce,envelope_digest,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,$3,$4,$5,$6,1050)",[jobId,wallet,n,proof,gas,fee]);
 await pool.query("INSERT INTO nevo_robinhood.protocol_fee_hashes(job_id,tx_hash) VALUES($1,$2)",[jobId,txHash]);
 return {jobId,txHash,proof};
}
async function persist(pool,s,success,change={}){
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[job]}=await c.query("SELECT * FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[s.jobId]);
 const {rows:[reservation]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[s.jobId]);
 const {rows:[attempt]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[s.jobId]);
 // Synthetic outcome only: tests the SQL transaction boundary, not live RPC.
 const observed={status:success?"protocol_fee_receipt_observed":"fee_receipt_reverted",receiptVerified:true,paymentAuthorized:false,broadcast:false,retryAllowed:false,jobId:s.jobId,txHash:s.txHash,proofDigest:s.proof,blockNumber:123,blockHash:h("99"),actualNetworkFeeWei:"100",chainId:4663,source:"platform_fee",eventIndex:2,treasuryAddress:d.treasury,feePayerAddress:wallet,rewardWei:reward,amountWei:fee,...change};
 const r=await persistReviewedFeeOutcome(c,{observed,reservation,attempt,job});
 await c.query("COMMIT");return r;
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
}
async function counts(pool,s){
 const {rows:[r]}=await pool.query("SELECT (SELECT status FROM nevo_robinhood.jobs WHERE id=$1) AS status,(SELECT count(*)::int FROM nevo_robinhood.protocol_fee_outcomes WHERE job_id=$1) AS outcomes,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1) AS payments,(SELECT count(*)::int FROM nevo_robinhood.protocol_fee_receipt_links WHERE job_id=$1) AS links,(SELECT count(*)::int FROM nevo_robinhood.revenue_receipts WHERE tx_hash=$2) AS revenues",[s.jobId,s.txHash]);return r;
}
test("fee accounting commits exactly once, blocks failed receipt completion, rolls back invalid revenue and survives restart",async()=>{
 assert.ok(url,"CI database URL required");
 const pool=new pg.Pool({connectionString:url,max:4});
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"};
 try{
 await initializeRobinhoodSchema(pool,env);
 for(const f of ["protocol-fee-execution-journal.sql","protocol-fee-ledger.sql","protocol-fee-accounting.sql"])await pool.query(await read(f));
 const s=await seed(pool,101,"10"),r=await seed(pool,102,"20");
 await assert.rejects(pool.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1",[s.jobId]),/immutable/);
 await assert.rejects(persist(pool,s,true,{amountWei:"20000000001"}),/mismatch/);
 await assert.rejects(persist(pool,s,true,{txHash:r.txHash}),/hash journal mismatch/);
 assert.deepEqual(await counts(pool,s),{status:"pending",outcomes:0,payments:0,links:0,revenues:0});
 const result=await Promise.all([persist(pool,s,true),persist(pool,s,true)]);
 assert.deepEqual(result.map(x=>x.status).sort(),["fee_accounting_already_recorded","fee_accounting_recorded"]);
 assert.deepEqual(await counts(pool,s),{status:"completed",outcomes:1,payments:1,links:1,revenues:1});
 assert.equal((await persist(pool,r,false)).jobCompleted,false);
 assert.equal((await persist(pool,r,false)).status,"fee_accounting_already_recorded");
 assert.deepEqual(await counts(pool,r),{status:"pending",outcomes:1,payments:0,links:0,revenues:0});
 await assert.rejects(pool.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1",[r.jobId]),/immutable/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.protocol_fee_outcomes SET actual_network_fee_wei=0 WHERE job_id=$1",[s.jobId]),/immutable/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.jobs SET result='{}'::jsonb WHERE id=$1",[s.jobId]),/immutable/);
 await assert.rejects(persist(pool,s,true,{actualNetworkFeeWei:"101"}),/drift/);
 await initializeRobinhoodSchema(pool,env);
 assert.deepEqual(await counts(pool,s),{status:"completed",outcomes:1,payments:1,links:1,revenues:1});
 assert.deepEqual(await counts(pool,r),{status:"pending",outcomes:1,payments:0,links:0,revenues:0});
 }finally{await pool.end();}
});
