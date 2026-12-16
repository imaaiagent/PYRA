import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {robinhoodSchema,initializeRobinhoodSchema} from "./robinhood-schema.mjs";
test("Robinhood schema isolates agent IDs, jobs, signatures, balances and payment intents",async()=>{
 const sql=robinhoodSchema(await readFile(new URL("./jobs.sql",import.meta.url),"utf8"));
 assert.ok(sql.includes("CREATE SCHEMA IF NOT EXISTS nevo_robinhood;"));
 assert.ok(sql.includes("CHECK(chain_id=4663)"));
 assert.ok(!sql.includes("nevo_engine"));assert.ok(!sql.includes("99901"));
 assert.ok(sql.includes("nevo_robinhood.payment_intents"));
});

test("initializer holds one transaction across the complete transformed baseline",async()=>{
 const calls=[];let released=false;const client={query:async(sql,args)=>{calls.push({sql,args});},release(){released=true;}};
 await initializeRobinhoodSchema({connect:async()=>client},{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:"fixture"});
 assert.equal(calls.length,12);assert.equal(calls[0].sql,"BEGIN");assert.equal(calls[1].sql,"SELECT pg_advisory_xact_lock(4663,8135)");assert.match(calls[2].sql,/pg_advisory_xact_lock/);
 assert.doesNotMatch(calls[3].sql,/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im);
 assert.match(calls[3].sql,/nevo_robinhood\.native_job_evidence/);
 assert.match(calls[4].sql,/DROP CONSTRAINT IF EXISTS assignment_trials_task_check/);assert.match(calls[5].sql,/ADD CONSTRAINT assignment_trials_task_check/);assert.match(calls[5].sql,/token_supply_report/);assert.match(calls[5].sql,/contract_security_report/);assert.match(calls[6].sql,/owner_discovery_snapshots/);assert.match(calls[7].sql,/signer_provision_requests/);assert.match(calls[8].sql,/guard_signer_identity/);assert.match(calls[8].sql,/key_version_resource/);assert.match(calls[9].sql,/guard_router_intent/);assert.match(calls[10].sql,/CREATE TABLE IF NOT EXISTS nevo_robinhood\.standard_gas_wallets/);assert.match(calls[10].sql,/guard_standard_gas_wallet/);assert.equal(calls[11].sql,"COMMIT");assert.equal(released,true);
});
test("schema error rolls back and missing explicit authorization never connects",async()=>{
 let connected=0,released=false;const calls=[];const pool={connect:async()=>{connected++;return {query:async(sql)=>{calls.push(sql);if(sql.includes("CREATE SCHEMA"))throw Error("fixture failure");},release(){released=true;}}}};
 await assert.rejects(initializeRobinhoodSchema(pool,{}),/authorization required/);assert.equal(connected,0);
 await assert.rejects(initializeRobinhoodSchema(pool,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:"fixture"}),/fixture failure/);assert.equal(calls.at(-1),"ROLLBACK");assert.equal(released,true);
});

test("new gas wallet migration failure rolls back entire schema transaction",async()=>{const calls=[];let released=false;const client={query:async(sql)=>{calls.push(sql);if(sql.includes("CREATE TABLE IF NOT EXISTS nevo_robinhood.standard_gas_wallets"))throw Error("gas wallet migration failed");},release(){released=true;}};await assert.rejects(initializeRobinhoodSchema({connect:async()=>client},{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:"fixture"}),/gas wallet migration failed/);assert.equal(calls.at(-1),"ROLLBACK");assert.equal(calls.includes("COMMIT"),false);assert.equal(released,true);});
