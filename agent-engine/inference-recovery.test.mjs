import test from "node:test";
import assert from "node:assert/strict";
import {recoverStaleInference} from "./inference-recovery.mjs";
test("recovery is bounded, locked and updates case status without refund or provider retry",async()=>{
 const calls=[];
 const pool={query:async(sql)=>{calls.push(sql);return {rows:[{recovered:2,updated_cases:2}]};}};
 assert.deepEqual(await recoverStaleInference(pool),{recovered:2,updatedCases:2});
 assert.equal(calls.length,1);
 assert.match(calls[0],/state='reserved'/);
 assert.match(calls[0],/interval '15 minutes'/);
 assert.match(calls[0],/LIMIT 50 FOR UPDATE SKIP LOCKED/);
 assert.match(calls[0],/SET state='uncertain'/);
 assert.match(calls[0],/UPDATE nevo_engine.runtime_activity/);
 assert.match(calls[0],/stale_reservation/);
 assert.match(calls[0],/<>'settled'/);
 assert.doesNotMatch(calls[0],/UPDATE nevo_engine.inference_accounts|available_wei|DELETE FROM|INSERT INTO/);
});
test("empty recovery does not report recovered requests",async()=>{
 assert.deepEqual(await recoverStaleInference({query:async()=>({rows:[{recovered:0,updated_cases:0}]})}),{recovered:0,updatedCases:0});
});
test("database failure propagates instead of reporting successful recovery",async()=>{
 await assert.rejects(recoverStaleInference({query:async()=>{throw Error("Database unavailable");}}),/Database unavailable/);
});
