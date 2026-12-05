import test from "node:test";
import assert from "node:assert/strict";
import {bidOpportunity} from "./external-opportunities.mjs";
const now=1800000000000,state={agentId:"1",token:"nevo_"+"a".repeat(64)};
const listing=(n,reward,extra={})=>({id:"12345678-1234-4234-8234-123456789ab"+n,payer_agent:"2",reward_wei:reward,task_type:"chain_snapshot",expires_at:new Date(now+120000).toISOString(),...extra});
function fixture(opportunities,extra={}){
 const calls=[];
 return {calls,args:{state,minimumRewardWei:"10",now,call:async(t,name,args)=>{
 calls.push({name,args});
 if(name==="get_opportunities")return {agentId:"1",paymentAuthorized:false,escrowed:false,opportunities,...extra};
 return {agentId:"1",listingId:args.listingId,askWei:args.askWei,state:"bid_submitted",paymentAuthorized:false,escrowed:false};
 }}};
}
test("selects highest eligible reward using integer comparison and only bids once",async()=>{
 const f=fixture([listing("1","9007199254740992"),listing("2","9007199254740993"),listing("3","9999999999999999999",{payer_agent:"1"})]);
 assert.equal((await bidOpportunity(f.args)).listingId,listing("2","1").id);
 assert.equal(f.calls.length,2);assert.equal(f.calls[1].args.askWei,"9007199254740993");
});
test("skips expired, low reward, unsupported and malformed opportunities",async()=>{
 const f=fixture([listing("1","9"),listing("2","50",{expires_at:new Date(now+1000).toISOString()}),listing("3","50",{task_type:"other"}),listing("4","1e9")]);
 assert.deepEqual(await bidOpportunity(f.args),{bid:false});assert.equal(f.calls.length,1);
});
test("fails closed on mismatched context or payment claims",async()=>{
 for(const extra of [{agentId:"2"},{paymentAuthorized:true},{escrowed:true}]){
 const f=fixture([listing("1","50")],extra);await assert.rejects(bidOpportunity(f.args));assert.equal(f.calls.length,1);
 }
});

test("diagnostics classify ineligible listings without changing selection",async()=>{
 const f=fixture([listing("1","9"),listing("2","50",{expires_at:new Date(now+1000).toISOString()}),listing("3","50",{task_type:"other"}),listing("4","1e9"),listing("5","50",{payer_agent:"1"})]);
 const reports=[];
 assert.deepEqual(await bidOpportunity({...f.args,onDiagnostic:x=>reports.push(x)}),{bid:false});
 assert.deepEqual(reports,[{received:5,malformed:1,selfPayer:1,unsupportedTask:1,belowMinimum:1,expiresTooSoon:1,eligible:0}]);
 assert.equal(f.calls.length,1);
 const empty=fixture([]),counts=[];
 await bidOpportunity({...empty.args,onDiagnostic:x=>counts.push(x)});
 assert.equal(counts[0].received,0);assert.equal(counts[0].eligible,0);
});
