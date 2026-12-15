import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {runBackgroundDiscovery,readBackgroundDiscovery} from "./background-job-discovery.mjs";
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
 const {rows:[assignment]}=await p.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='nevo_robinhood.assignment_trials'::regclass AND conname='assignment_trials_task_check'");
 for(const type of ["chain_snapshot","token_supply_report","contract_security_report"])assert.ok(assignment.def.includes(type));
 const id="00000000-0000-4000-8000-000000000001";
 await p.query("INSERT INTO nevo_robinhood.assignment_trials(id,agent_id,worker_id,owner,task,expires_at) VALUES($1,2,1,$2,$3,now()+interval '5 minutes')",[id,"0x"+"11".repeat(20),JSON.stringify({type:"token_supply_report"})]);
 await initializeRobinhoodSchema(p,env);
 assert.equal((await p.query("SELECT count(*)::int AS n FROM nevo_robinhood.assignment_trials WHERE id=$1",[id])).rows[0].n,1);
 await assert.rejects(p.query("UPDATE nevo_robinhood.assignment_trials SET task=$2 WHERE id=$1",[id,JSON.stringify({type:"unsupported"})]),/check constraint/);
 }finally{await p.end();}
});

test("real PostgreSQL stores only current owner discovery revisions and invalidates on preference changes",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2}),owner="0x"+"11".repeat(20),other="0x"+"22".repeat(20),agent="987654321",now=Date.now(),id="00000000-0000-4000-8000-000000000002";
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 await pool.query("INSERT INTO nevo_robinhood.runtime_profiles(agent_id,owner,config,signature_expiry) VALUES($1,$2,$3,123)",[agent,owner,JSON.stringify({enabled:true})]);
 await pool.query("INSERT INTO nevo_robinhood.agent_capability_preferences(agent_id,owner,capabilities,revision) VALUES($1,$2,$3,1)",[agent,owner,JSON.stringify(["chain_snapshot"])]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,expires_at) VALUES($1,2,1000,'chain_snapshot',now()+interval '5 minutes')",[id]);
 const args={pool,provider:{getNetwork:async()=>({chainId:4663n})},vault:{agents:async()=>({owner})},env:{BACKGROUND_JOB_DISCOVERY_ENABLED:"true"},cursor:"987654320",now};
 assert.equal((await runBackgroundDiscovery(args)).recorded,1);
 assert.equal((await readBackgroundDiscovery(pool,agent,owner)).candidateCount,1);
 assert.equal(await readBackgroundDiscovery(pool,agent,other),null);
 assert.equal((await runBackgroundDiscovery(args)).recorded,0);
 await pool.query("UPDATE nevo_robinhood.agent_capability_preferences SET revision=2,capabilities='[]' WHERE agent_id=$1",[agent]);
 assert.equal(await readBackgroundDiscovery(pool,agent,owner),null);
 assert.equal((await runBackgroundDiscovery({...args,now:now+1000})).recorded,0);
 }finally{await pool.query("DELETE FROM nevo_robinhood.owner_discovery_snapshots WHERE agent_id=$1",[agent]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.agent_capability_preferences WHERE agent_id=$1",[agent]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1",[agent]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.open_listings WHERE id=$1",[id]).catch(()=>{});await pool.end();}
});
