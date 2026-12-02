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
