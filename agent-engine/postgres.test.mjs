import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
test("PostgreSQL schema and payment intent uniqueness",{skip:!process.env.TEST_DATABASE_URL},async()=>{
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
 try{
 await pool.query(await readFile(new URL("./jobs.sql",import.meta.url),"utf8"));
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 const id=randomUUID();
 await c.query("INSERT INTO nevo_engine.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,1,2,100,'{}')",[id]);
 const sql="INSERT INTO nevo_engine.payment_intents(job_id,chain_id,operator_address) VALUES($1,99901,$2)";
 const args=[id,"0x"+"1".repeat(40)];
 await c.query(sql,args);
 await assert.rejects(c.query(sql,args),{code:"23505"});
 }finally{await c.query("ROLLBACK");c.release();}
 }finally{await pool.end();}
});

test("PostgreSQL evidence projection distinguishes unchecked, native, external and changed results",{skip:!process.env.TEST_DATABASE_URL},async()=>{
 const {publishNativeResult,JOB_EVIDENCE_COLUMNS,JOB_EVIDENCE_JOINS}=await import("./job-evidence.mjs");
 const {executeRegisteredTask}=await import("./capability-registry.mjs");
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
 try{
  await pool.query(await readFile(new URL("./jobs.sql",import.meta.url),"utf8"));
  const c=await pool.connect();
  try{
   await c.query("BEGIN");
   const id=randomUUID(),task={type:"chain_snapshot"};
   await c.query("INSERT INTO nevo_engine.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,1,2,100,$2::jsonb)",[id,JSON.stringify(task)]);
   const status=async()=>{const {rows:[row]}=await c.query("SELECT "+JOB_EVIDENCE_COLUMNS+" FROM nevo_engine.jobs j "+JOB_EVIDENCE_JOINS+" WHERE j.id=$1",[id]);return row;};
   assert.equal((await status()).evidence_status,"not_checked");
   const block={number:100,hash:"0x"+"a".repeat(64),timestamp:1700000000};
   const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>block};
   const out=await executeRegisteredTask(task,provider);
   await publishNativeResult(c,{id,task},out,provider);
   assert.equal((await status()).evidence_status,"verified");
   assert.equal((await status()).evidence_source,"native_registry_review");
   assert.equal((await status()).evidence_result_digest,out.digest);
   await c.query("UPDATE nevo_engine.jobs SET result=jsonb_set(result,'{digest}',to_jsonb($2::text)) WHERE id=$1",[id,"b".repeat(64)]);
   assert.equal((await status()).evidence_status,"not_verified");
   assert.equal((await status()).evidence_result_digest,null);
   await c.query("DELETE FROM nevo_engine.native_job_evidence WHERE job_id=$1",[id]);
   await c.query("UPDATE nevo_engine.jobs SET result=NULL WHERE id=$1",[id]);
   await c.query("INSERT INTO nevo_engine.external_job_proposals(job_id,worker_agent,owner,result_text,result_digest) VALUES($1,2,$2,$3,$4)",[id,"0x"+"1".repeat(40),JSON.stringify(out.result),out.digest]);
   assert.equal((await status()).evidence_status,"not_checked");
   await c.query("INSERT INTO nevo_engine.external_evidence_checks(job_id,result_digest,evidence) VALUES($1,$2,$3::jsonb)",[id,out.digest,JSON.stringify({state:"evidence_verified",resultDigest:out.digest,paymentAuthorized:false})]);
   assert.equal((await status()).evidence_status,"verified");
   assert.equal((await status()).evidence_source,"external_snapshot_review");
   await c.query("UPDATE nevo_engine.jobs SET result=$2::jsonb WHERE id=$1",[id,JSON.stringify({...out,digest:"c".repeat(64)})]);
   assert.equal((await status()).evidence_status,"not_verified");
  }finally{await c.query("ROLLBACK");c.release();}
 }finally{await pool.end();}
});

test("PostgreSQL reputation counts recorded evidence and settlements separately",{skip:!process.env.TEST_DATABASE_URL},async()=>{
 const {rankingSql,rankingFields}=await import("./agent-profiles.mjs");
 const {publishNativeResult}=await import("./job-evidence.mjs");
 const {executeRegisteredTask}=await import("./capability-registry.mjs");
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
 try{
  await pool.query(await readFile(new URL("./jobs.sql",import.meta.url),"utf8"));
  const c=await pool.connect();
  try{
   await c.query("BEGIN");
   const worker="987654321",payer="987654322",task={type:"chain_snapshot"};
   const block={number:100,hash:"0x"+"a".repeat(64),timestamp:1700000000};
   const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>block};
   const out=await executeRegisteredTask(task,provider);
   let nonce=0;
   async function job({native=false,external=false,settled=false,cancelled=false,tampered=false}={}){
    const id=randomUUID();
    await c.query("INSERT INTO nevo_engine.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,$2,$3,100,$4::jsonb)",[id,payer,worker,JSON.stringify(task)]);
    if(native)await publishNativeResult(c,{id,task},out,provider);
    else if(external){
     await c.query("INSERT INTO nevo_engine.external_job_proposals(job_id,worker_agent,owner,result_text,result_digest) VALUES($1,$2,$3,$4,$5)",[id,worker,"0x"+"1".repeat(40),JSON.stringify(out.result),out.digest]);
     await c.query("INSERT INTO nevo_engine.external_evidence_checks(job_id,result_digest,evidence) VALUES($1,$2,$3::jsonb)",[id,out.digest,JSON.stringify({state:"evidence_verified",resultDigest:out.digest,paymentAuthorized:false})]);
    }
    if(settled||tampered)await c.query("UPDATE nevo_engine.jobs SET result=$2::jsonb WHERE id=$1",[id,JSON.stringify(tampered?{...out,digest:"b".repeat(64)}:out)]);
    if(cancelled)await c.query("UPDATE nevo_engine.jobs SET status='cancelled' WHERE id=$1",[id]);
    if(settled){
     await c.query("UPDATE nevo_engine.jobs SET status='completed' WHERE id=$1",[id]);
     await c.query("INSERT INTO nevo_engine.payment_intents(job_id,chain_id,operator_address,nonce,tx_hash,signed_transaction,status) VALUES($1,99901,$2,$3,$4,'fixture','confirmed')",[id,"0x"+"9".repeat(40),nonce++,randomUUID()]);
    }
   }
   await job({native:true,settled:true});
   await job({native:true});
   await job({native:true,settled:true,tampered:true});
   await job({native:true,cancelled:true});
   await job({external:true});
   await job({settled:true});
   const {rows:[row]}=await c.query(rankingSql,[worker,worker]);
   const metrics=rankingFields(row);
   assert.equal(metrics.settledJobs,"3");assert.equal(metrics.earnedWei,"300");
   assert.equal(metrics.reputationScore,"1");assert.equal(metrics.researchCount,"3");
   assert.deepEqual(metrics.capabilityStats.chain_snapshot,{verifiedJobs:"3",settledJobs:"3",reputationPoints:"1",earnedWei:"300"});
   assert.equal(metrics.winRateBps,null);
  }finally{await c.query("ROLLBACK");c.release();}
 }finally{await pool.end();}
});
