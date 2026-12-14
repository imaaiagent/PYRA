import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
test("real PostgreSQL concurrent initialization preserves legacy schema and separates chain records",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;
 assert.ok(url,"CI database URL required");
 const p=new pg.Pool({connectionString:url,max:4});
 try{
 await p.query("CREATE SCHEMA IF NOT EXISTS nevo_engine; CREATE TABLE IF NOT EXISTS nevo_engine.legacy_sentinel(id integer PRIMARY KEY); INSERT INTO nevo_engine.legacy_sentinel VALUES (7) ON CONFLICT DO NOTHING");
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"};
 await Promise.all([initializeRobinhoodSchema(p,env),initializeRobinhoodSchema(p,env)]);
 await initializeRobinhoodSchema(p,env);
 const {rows:[r]}=await p.query("SELECT to_regclass('nevo_robinhood.native_job_evidence') IS NOT NULL AS evidence, to_regclass('nevo_robinhood.payment_intents') IS NOT NULL AS payments, (SELECT count(*)::int FROM nevo_engine.legacy_sentinel WHERE id=7) AS legacy, (SELECT count(*)::int FROM nevo_robinhood.jobs) AS jobs");
 assert.deepEqual(r,{evidence:true,payments:true,legacy:1,jobs:0});
 const {rows:constraints}=await p.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='nevo_robinhood.payment_intents'::regclass");
 assert.ok(constraints.some(x=>/chain_id\s*=\s*4663/.test(x.def)));
 }finally{await p.end();}
});
