import test from "node:test";
import assert from "node:assert/strict";
import {observationStatus,validatedRequests,verifiedResult,deadlinePassed,taskCounts} from "./src/runtime-monitor.js";
const now=Date.parse("2026-12-24T08:00:00Z"),owner="0x"+"ab".repeat(20),agentId="2",at=new Date(now-60_000).toISOString();
const row={id:"12345678-1234-4123-8123-123456789012",agent_id:"1",worker_id:agentId,task:{type:"chain_snapshot"},state:"queued",created_at:at,expires_at:new Date(now+60000).toISOString()};
const response={agentId,owner,paymentAuthorized:false,requests:[row]};
test("runtime labels distinguish configured, blocked, stale and observed",()=>{
 assert.equal(observationStatus(null,now).label,"Not configured");
 assert.equal(observationStatus({config:{enabled:false}},now).label,"Paused by owner");
 assert.equal(observationStatus({config:{enabled:true}},now).label,"Awaiting observation");
 const runtime={config:{enabled:true},observed_at:at,report:{state:"observing",paymentAuthorized:false}};
 assert.equal(observationStatus(runtime,now).label,"Observed");
 assert.equal(observationStatus({...runtime,observed_at:new Date(now-601000).toISOString()},now).label,"Observation stale");
 assert.equal(observationStatus({...runtime,observed_at:"invalid"},now).label,"Observation unavailable");
 assert.equal(observationStatus({...runtime,report:{state:"paused",paymentAuthorized:false}},now).label,"Blocked at last observation");
 assert.equal(observationStatus({...runtime,report:{state:"observing",paymentAuthorized:true}},now).label,"Observation unavailable");
});
test("owner task history rejects mismatched owner, ID, payment authorization, unknown or duplicate records",()=>{
 assert.equal(validatedRequests(response,agentId,owner,"assignments")[0].source,"assignments");
 for(const invalid of [{...response,owner:"someone else"},{...response,agentId:"3"},{...response,paymentAuthorized:true},{...response,requests:[{...row,worker_id:"3"}]},{...response,requests:[{...row,state:"completed"}]},{...response,requests:[row,row]}])assert.throws(()=>validatedRequests(invalid,agentId,owner,"assignments"));
 assert.equal(validatedRequests({...response,requests:[{id:row.id,task:row.task,state:"running",created_at:at}]},agentId,owner,"research")[0].source,"research");
});
test("verified result needs matching evidence and no payment authority",()=>{
 const result={digest:"abc",paymentAuthorized:false,result:{type:"chain_snapshot"}},evidence={state:"evidence_verified",resultDigest:"abc",taskType:"chain_snapshot",paymentAuthorized:false};
 const verified={...row,state:"verified",result,evidence};
 assert.equal(verifiedResult(verified),true);
 assert.equal(verifiedResult({...verified,state:"queued"}),false);
 assert.equal(verifiedResult({...verified,evidence:{...evidence,resultDigest:"other"}}),false);
 assert.equal(verifiedResult({...verified,result:{...result,paymentAuthorized:true}}),false);
 assert.equal(verifiedResult({...verified,result:{...result,result:{type:"wallet_balance_report"}}}),false);
});
test("expired queued/running records never become assumed failures",()=>{
 assert.equal(deadlinePassed(row,now),false);
 assert.equal(deadlinePassed({...row,expires_at:at},now),true);
 assert.equal(deadlinePassed({...row,state:"verified",expires_at:at},now),false);
 assert.deepEqual(taskCounts([row,{...row,state:"running"},{...row,state:"verified"},{...row,state:"failed"}]),{queued:1,running:1,verified:1,failed:1});
});
