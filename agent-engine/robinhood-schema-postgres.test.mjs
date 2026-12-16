import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {inspectOperatorPaymentConflicts} from "./signer-provisioning.mjs";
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

test("real PostgreSQL pins signer ring and version, rejects cross-ring changes and duplicate resources",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2});
 const a="987654322",b="987654323",owner="0x"+"11".repeat(20),vault="0x"+"22".repeat(20),op="0x"+"33".repeat(20),ring="projects/verion-test/locations/us-east1/keyRings/pilot",keyRef="verion-"+"a".repeat(43),resource=ring+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1";
 const insert="INSERT INTO nevo_robinhood.signer_provision_requests(agent_id,owner,vault,request_id,expires_at,signature,key_ring) VALUES($1,$2,$3,$4,123,'fixture',$5)";
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 await assert.rejects(pool.query(insert,[a,owner,vault,"0x"+"11".repeat(32),null]),/pinned ring/);
 await pool.query(insert,[a,owner,vault,"0x"+"11".repeat(32),ring]);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.signer_provision_requests SET key_ring=$2 WHERE agent_id=$1",[a,ring+"-other"]),/immutable/);
 const update="UPDATE nevo_robinhood.signer_provision_requests SET state='provisioned',operator_address=$2,key_ref=$3,key_version_resource=$4 WHERE agent_id=$1";
 await assert.rejects(pool.query(update,[a,op,keyRef,resource.replace("/1","/2")]),/check constraint/);
 await pool.query(update,[a,op,keyRef,resource]);
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 assert.equal((await pool.query("SELECT key_version_resource FROM nevo_robinhood.signer_provision_requests WHERE agent_id=$1",[a])).rows[0].key_version_resource,resource);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.signer_provision_requests SET operator_address=$2 WHERE agent_id=$1",[a,"0x"+"44".repeat(20)]),/immutable/);
 await pool.query(insert,[b,owner,vault,"0x"+"22".repeat(32),ring]);
 await assert.rejects(pool.query(update,[b,"0x"+"55".repeat(20),keyRef,resource]),/unique constraint/);
 }finally{await pool.query("DELETE FROM nevo_robinhood.signer_provision_requests WHERE agent_id IN ($1,$2)",[a,b]).catch(()=>{});await pool.end();}
});

test("real PostgreSQL detects unresolved operator reuse across different payers and settlement paths",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2});
 const server="00000000-0000-4000-8000-000000000071",local="00000000-0000-4000-8000-000000000072",op="0x"+"77".repeat(20),other="0x"+"88".repeat(20);
 const scan=(agentId,operator=op)=>inspectOperatorPaymentConflicts({pool,agentId,operator});
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,71,73,1000,$3),($2,72,73,1000,$3)",[server,local,JSON.stringify({type:"chain_snapshot"})]);
 assert.deepEqual(await scan("71"),{crossAgent:false,unresolved:false});
 await pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,status) VALUES($1,4663,$2,1,'prepared')",[server,op]);
 assert.deepEqual(await scan("71"),{crossAgent:false,unresolved:true});
 assert.deepEqual(await scan("72"),{crossAgent:true,unresolved:true});
 assert.deepEqual(await scan("72",other),{crossAgent:false,unresolved:false});
 await pool.query("INSERT INTO nevo_robinhood.native_settlement_reservations(job_id,payer_agent,reward_wei,result_digest,approval,signature,expires_at,usage_day) VALUES($1,72,1000,$2,'{}','fixture',now()-interval '1 minute',current_date)",[local,"a".repeat(64)]);
 await pool.query("INSERT INTO nevo_robinhood.local_settlement_attempts(job_id,operator_address,nonce,attempt_block,attempt_timestamp,max_gas_wei) VALUES($1,$2,2,1,1,1000)",[local,op]);
 assert.deepEqual(await scan("71"),{crossAgent:true,unresolved:true});
 await pool.query("UPDATE nevo_robinhood.payment_intents SET status='failed' WHERE job_id=$1",[server]);
 assert.deepEqual(await scan("72"),{crossAgent:false,unresolved:true});
 await pool.query("UPDATE nevo_robinhood.local_settlement_attempts SET state='failed',tx_hash=$2 WHERE job_id=$1",[local,"0x"+"77".repeat(32)]);
 assert.deepEqual(await scan("71"),{crossAgent:false,unresolved:false});
 }finally{
 await pool.query("DELETE FROM nevo_robinhood.local_settlement_attempts WHERE job_id=$1",[local]).catch(()=>{});
 await pool.query("DELETE FROM nevo_robinhood.native_settlement_reservations WHERE job_id=$1",[local]).catch(()=>{});
 await pool.query("DELETE FROM nevo_robinhood.payment_intents WHERE job_id=$1",[server]).catch(()=>{});
 await pool.query("DELETE FROM nevo_robinhood.jobs WHERE id IN ($1,$2)",[server,local]).catch(()=>{});
 await pool.end();
 }
});

 test("standard gas wallet identity is separate and immutable in PostgreSQL",async()=>{const url=process.env.ROBINHOOD_DATABASE_URL,p=new pg.Pool({connectionString:url,max:2}),agent="987654399",owner="0x"+"11".repeat(20),vault="0x"+"22".repeat(20),router="0x"+"33".repeat(20),wallet="0x"+"44".repeat(20),ring="projects/verion-test/locations/us-east1/keyRings/gas",ref="verion-"+"a".repeat(43),resource=ring+"/cryptoKeys/"+ref+"/cryptoKeyVersions/1";try{await initializeRobinhoodSchema(p,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url});await p.query("INSERT INTO nevo_robinhood.standard_gas_wallets(agent_id,owner,vault,router,router_code_hash,request_id,key_ring,expires_at,signature) VALUES($1,$2,$3,$4,$5,$6,$7,123,$8)",[agent,owner,vault,router,"0x"+"11".repeat(32),"0x"+"22".repeat(32),ring,"0x"+"aa".repeat(65)]);await assert.rejects(p.query("UPDATE nevo_robinhood.standard_gas_wallets SET owner=$2 WHERE agent_id=$1",[agent,wallet]),/immutable/);await p.query("UPDATE nevo_robinhood.standard_gas_wallets SET state='provisioned',gas_wallet=$2,key_ref=$3,key_version_resource=$4 WHERE agent_id=$1",[agent,wallet,ref,resource]);await assert.rejects(p.query("UPDATE nevo_robinhood.standard_gas_wallets SET gas_wallet=$2 WHERE agent_id=$1",[agent,owner]),/immutable/);await assert.rejects(p.query("DELETE FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1",[agent]),/immutable/);await initializeRobinhoodSchema(p,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url});assert.equal((await p.query("SELECT gas_wallet FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1",[agent])).rows[0].gas_wallet,wallet);}finally{await p.end();}});

import {applyStandardSchema} from "./standard-schema-migration.mjs";
test("standard schema migration verifies existing real PostgreSQL guards without touching legacy rows",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2});
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 const env={ROBINHOOD_DATABASE_URL:url,STANDARD_SCHEMA_MIGRATION_ENABLED:"true",STANDARD_SCHEMA_MIGRATION_ACK:"standard-agent-schema-v1",SETTLEMENT_PAUSED:"true"};
 const result=await applyStandardSchema({pool,provider:{getNetwork:async()=>({chainId:4663n})},env});
 assert.deepEqual(result,{status:"already_applied",tables:6,paymentAuthorized:false,broadcast:false});
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_engine.legacy_sentinel WHERE id=7")).rows[0].n,1);
 }finally{await pool.end();}
});
