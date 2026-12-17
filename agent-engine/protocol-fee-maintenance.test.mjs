import test from "node:test";
import assert from "node:assert/strict";
import {runFeeMaintenance} from "./protocol-fee-maintenance.mjs";
test("maintenance rejects unknown modes and disabled apply before reading manifest or connecting",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};
 const pool={connect:fail};
 for(const args of [["apply-schema-only","approval.json"],["apply"],["inspect","extra"],["apply-schema-only"]]){
 await assert.rejects(runFeeMaintenance({args,env:{},pool,readManifest:fail}),/Maintenance command blocked/);
 }
 assert.equal(calls,0);
});
test("default maintenance operation is read-only and emits SQL digest",async()=>{
 const statements=[];
 const client={async query(q){statements.push(q);if(q.includes("SELECT relname"))return {rows:[{relname:"jobs"}]};if(q.includes("pg_get_viewdef"))return {rows:[{definition:null}]};return {rows:[]};},release(){}};
 const result=await runFeeMaintenance({env:{ROBINHOOD_DATABASE_URL:"fixture"},pool:{options:{connectionString:"fixture"},connect:async()=>client}});
 assert.equal(result.status,"production_schema_observed");assert.match(result.sqlDigest,/^[a-f0-9]{64}$/);
 assert.equal(result.migrationApplied,false);assert.equal(result.broadcast,false);
 assert.equal(statements[0],"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");assert.equal(statements.at(-1),"ROLLBACK");
});

test("quarantine inspect requires paused read-only scope before connecting",async()=>{
 let calls=0;const pool={connect(){calls++;throw Error("unexpected connection")}};
 for(const env of [{},{SETTLEMENT_PAUSED:"true"},{SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only"}])await assert.rejects(runFeeMaintenance({args:["inspect-quarantine"],env,pool}),/Maintenance command blocked/);
 await assert.rejects(runFeeMaintenance({args:["inspect-quarantine","extra"],env:{},pool}),/Maintenance command blocked/);
 assert.equal(calls,0);
});
