import test from "node:test";
import assert from "node:assert/strict";
import {observationStatus,validatedRequests,verifiedResult,deadlinePassed,taskCounts,validatedLiveObservation,liveObservationFreshness} from "./src/runtime-monitor.js";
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

const live={agentId,owner,mode:"on_demand_readonly",chainId:4663,observedAt:at,blockTimestamp:at,blockNumber:123,blockHash:"0x"+"ab".repeat(32),vaultBalanceWei:"60000",operatorAccountType:"eoa",operatorBalanceWei:"150000",legacyFundingScope:"legacy_advisory_only",capitalReserveWei:"100",gasReserveWei:"100",maxGasWei:"100",operatorGasBalanceWei:"150000",gasPriceWei:"1",gasEstimateWei:"150000",gasUnitsAssumption:150000,profileStatus:"enabled",checks:"clear",blockers:[],paymentAuthorized:false,executionAuthorized:false,broadcast:false,storageWritten:false,modelCalled:false};
test("live observation is owner-scoped and rejects inconsistent or unsafe responses",()=>{
 assert.equal(validatedLiveObservation(live,agentId,owner),live);
 for(const invalid of [{owner:"wrong"},{agentId:"3"},{chainId:1},{paymentAuthorized:true},{executionAuthorized:true},{broadcast:true},{storageWritten:true},{modelCalled:true},{gasEstimateWei:"1"},{gasPriceWei:null},{operatorGasBalanceWei:null},{blockHash:"wrong"},{profileStatus:"paused"}])assert.throws(()=>validatedLiveObservation({...live,...invalid},agentId,owner));
 const missing={...live,operatorBalanceWei:null,operatorGasBalanceWei:null,gasPriceWei:null,gasEstimateWei:null,checks:"blocked",blockers:["gas_quote_unavailable"]};
 assert.equal(validatedLiveObservation(missing,agentId,owner),missing);
});
test("live snapshot and chain block have independent freshness checks",()=>{
 assert.deepEqual(liveObservationFreshness(live,now),{fresh:true,label:"Live snapshot observed"});
 assert.equal(liveObservationFreshness(live,now+31000).fresh,false);
 assert.equal(liveObservationFreshness({...live,blockTimestamp:new Date(now-601000).toISOString()},now).fresh,false);
 assert.equal(liveObservationFreshness({...live,observedAt:new Date(now+61000).toISOString()},now).fresh,false);
 assert.equal(liveObservationFreshness(null,now).fresh,false);
});

test("contract operator observations cannot be shown as gas signer funding",()=>{
 const contract={...live,operatorAccountType:"contract",operatorGasBalanceWei:null,checks:"blocked",blockers:["legacy_operator_not_plain_eoa"]};
 assert.equal(validatedLiveObservation(contract,agentId,owner),contract);
 assert.throws(()=>validatedLiveObservation({...contract,operatorGasBalanceWei:"150000"},agentId,owner));
 assert.throws(()=>validatedLiveObservation({...live,legacyFundingScope:undefined},agentId,owner));
 assert.equal(liveObservationFreshness(contract,now).label,"Live snapshot observed");
});
