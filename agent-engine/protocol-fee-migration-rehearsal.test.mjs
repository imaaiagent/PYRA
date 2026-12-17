import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {rehearseProtocolFeeMigration,commitProtocolFeeMigrationFixture} from "./protocol-fee-migration-rehearsal.mjs";
test("migration rehearsal rejects production-like database targets before connecting",async()=>{
 const url="postgresql://localhost/production";
 await assert.rejects(rehearseProtocolFeeMigration({pool:{options:{connectionString:url},connect(){throw Error("unexpected connection")}},env:{ROBINHOOD_DATABASE_URL:url,SETTLEMENT_PAUSED:"true",VERION_FEE_MIGRATION_REHEARSAL:"isolated-ci-only"}}),/Disposable local database required/);
});
test("fee migration rehearses actual legacy schema and rolls back every new table",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true",SETTLEMENT_PAUSED:"true",VERION_FEE_MIGRATION_REHEARSAL:"isolated-ci-only"};
 const pool=new pg.Pool({connectionString:url,max:1});
 try{
 await initializeRobinhoodSchema(pool,env);
 for(const f of ["standard-privy-wallet-reviews.sql","privy-production-consents.sql","privy-execution-journal.sql","privy-voucher-reservations.sql","privy-consent-generations.sql"])await pool.query(await readFile(new URL("./"+f,import.meta.url),"utf8"));
 // Non-empty synthetic legacy ledger: no actual signing or broadcast.
 const job="81000000-0000-4000-8000-000000000901";
 const hash="0x"+"91".repeat(32);
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,status) VALUES($1,91,92,1000,$2,$3,'completed')",[job,{type:"chain_snapshot"},{digest:"91".repeat(32)}]);
 await pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,tx_hash,signed_transaction,status) VALUES($1,4663,$2,1,$3,'synthetic-ci-fixture','confirmed')",[job,"0x"+"91".repeat(20),hash]);
 const before=(await pool.query("SELECT * FROM nevo_robinhood.confirmed_job_payments ORDER BY job_id")).rows;
 assert.equal(before.length,1);
 assert.equal(before[0].tx_hash,hash);
 const result=await rehearseProtocolFeeMigration({pool,env});
 const after=(await pool.query("SELECT * FROM nevo_robinhood.confirmed_job_payments ORDER BY job_id")).rows;
 assert.deepEqual(after,before);
 assert.equal(result.status,"fee_migration_rehearsed");
 assert.equal(result.rolledBack,true);assert.equal(result.ledgerPreserved,true);assert.equal(result.paymentAuthorized,false);
 assert.ok(result.guardsChecked>=17);
 await assert.rejects(commitProtocolFeeMigrationFixture({pool,env}),/Commit fixture disabled/);
 const fixtureEnv={...env,VERION_FEE_MIGRATION_COMMIT_FIXTURE:"isolated-ci-only"};
 const installed=await commitProtocolFeeMigrationFixture({pool,env:fixtureEnv});
 assert.equal(installed.status,"fee_migration_fixture_committed");
 assert.equal(installed.productionActivated,false);
 assert.equal(installed.broadcast,false);
 const {rows:[schema]}=await pool.query("SELECT to_regclass('nevo_robinhood.protocol_fee_attempts') IS NOT NULL AS attempts,to_regclass('nevo_robinhood.protocol_fee_outcomes') IS NOT NULL AS outcomes");
 assert.deepEqual(schema,{attempts:true,outcomes:true});
 await initializeRobinhoodSchema(pool,env);
 assert.deepEqual((await pool.query("SELECT * FROM nevo_robinhood.confirmed_job_payments ORDER BY job_id")).rows,before);
 await assert.rejects(commitProtocolFeeMigrationFixture({pool,env:fixtureEnv}),/partially installed fee schema/);
 
 }finally{await pool.end();}
});
