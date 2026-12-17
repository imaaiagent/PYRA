import test from "node:test";
import assert from "node:assert/strict";
import {inspectProductionFeeSchema} from "./protocol-fee-production-inspection.mjs";
test("schema inventory rejects mismatched database before connection",async()=>{
 await assert.rejects(inspectProductionFeeSchema({pool:{options:{connectionString:"fixture-b"},connect(){throw Error("unexpected connection")}},env:{ROBINHOOD_DATABASE_URL:"fixture-a"}}),/Database target mismatch/);
});
test("schema inventory is read-only and reports missing prerequisites",async()=>{
 const statements=[];let released=false;
 const client={async query(q){statements.push(q);if(q.includes("SELECT relname"))return {rows:[{relname:"jobs"}]};if(q.includes("pg_get_viewdef"))return {rows:[{definition:null}]};return {rows:[]};},release(){released=true;}};
 const r=await inspectProductionFeeSchema({pool:{options:{connectionString:"fixture"},connect:async()=>client},env:{ROBINHOOD_DATABASE_URL:"fixture",SETTLEMENT_PAUSED:"true"}});
 assert.equal(r.status,"production_schema_observed");assert.ok(r.missing.includes("confirmed_job_payments"));assert.equal(r.migrationApplied,false);assert.equal(r.unresolved,null);assert.equal(r.broadcast,false);assert.equal(statements[0],"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");assert.equal(statements.at(-1),"ROLLBACK");assert.equal(released,true);
});
