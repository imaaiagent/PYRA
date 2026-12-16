import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
test("optional fee ledger survives legacy startup and Privy schema reinitialization",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;
 assert.ok(url);
 const target=new URL(url);
 assert.ok(["localhost","127.0.0.1"].includes(target.hostname));
 assert.equal(target.pathname,"/verion_fee_ci");
 const pool=new pg.Pool({connectionString:url,max:2});
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"};
 const sql=async name=>pool.query(await readFile(new URL("./"+name,import.meta.url),"utf8"));
 try{
 await initializeRobinhoodSchema(pool,env);
 for(const name of ["standard-privy-wallet-reviews.sql","privy-production-consents.sql","privy-execution-journal.sql"])await sql(name);
 const job="81000000-0000-4000-8000-000000000901",hash="0x"+"91".repeat(32);
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,status) VALUES($1,91,92,1000,$2,$3,'completed')",[job,{type:"chain_snapshot"},{digest:"91".repeat(32)}]);
 await pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,tx_hash,signed_transaction,status) VALUES($1,4663,$2,1,$3,'synthetic-ci-fixture','confirmed')",[job,"0x"+"91".repeat(20),hash]);
 const rows=async()=>(await pool.query("SELECT * FROM nevo_robinhood.confirmed_job_payments ORDER BY job_id")).rows;
 const legacy=await rows();assert.equal(legacy.length,1);assert.equal(legacy[0].tx_hash,hash);
 // Stub isolates the optional refresh hook, not fee receipt validation.
 // The real accounting implementation is covered on the fee review branch.
 await pool.query(`CREATE TABLE nevo_robinhood.fee_ci_sentinel(job_id uuid,tx_hash text,created_at timestamptz);
 INSERT INTO nevo_robinhood.fee_ci_sentinel VALUES('81000000-0000-4000-8000-000000000902','0x${"92".repeat(32)}','2026-01-01T00:00:00Z');
 CREATE FUNCTION nevo_robinhood.refresh_protocol_fee_payment_view() RETURNS void LANGUAGE plpgsql AS $fixture$
 DECLARE original text;
 BEGIN
 SELECT pg_get_viewdef('nevo_robinhood.confirmed_job_payments'::regclass,true) INTO original;
 IF position('fee_ci_sentinel' in original)=0 THEN
 EXECUTE 'CREATE OR REPLACE VIEW nevo_robinhood.confirmed_job_payments AS '||regexp_replace(original,';[[:space:]]*$','')||' UNION ALL SELECT job_id,tx_hash,created_at FROM nevo_robinhood.fee_ci_sentinel';
 END IF;
 END $fixture$;
 SELECT nevo_robinhood.refresh_protocol_fee_payment_view();`);
 const before=await rows();assert.equal(before.length,2);
 await initializeRobinhoodSchema(pool,env);assert.deepEqual(await rows(),before);
 await sql("privy-execution-journal.sql");assert.deepEqual(await rows(),before);
 await initializeRobinhoodSchema(pool,env);assert.deepEqual(await rows(),before);
 }finally{await pool.end();}
});
