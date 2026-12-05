import test from "node:test";
import assert from "node:assert/strict";
import {rankCapabilityBids,recommendMatch} from "./matching.mjs";
const id="00000000-0000-4000-8000-000000000001",owner="0x"+"11".repeat(20),other="0x"+"22".repeat(20),zero="0x"+"00".repeat(20),hash="0x"+"ab".repeat(32);
const listing={id,task_type:"chain_snapshot",payer_agent:"1",reward_wei:"100"};
const row=(worker,ask,total,same,match=true)=>({worker_agent:worker,ask_wei:ask,completed_jobs:total,same_task_jobs:same,registered:true,capabilityMatch:match});
test("rank declared capability first, same-task history, total settlements, bid price and agent ID",()=>{
 const rows=[row("1","1","99","99"),row("2","101","99","99"),row("3","20","99","99",false),row("4","80","2","2"),row("5","90","4","2"),row("6","70","4","2"),row("7","70","4","2"),row("8","10","10","1"),{...row("9","10","100","100"),registered:false}];
 const r=rankCapabilityBids(listing,rows);
 assert.deepEqual(r.map(x=>x.worker_agent),["6","7","5","4","8","3"]);
 assert.ok(r.every(x=>x.paymentAuthorized===false));
 assert.throws(()=>rankCapabilityBids({...listing,task_type:"market_intelligence_report"},rows),/not open/);
 assert.throws(()=>rankCapabilityBids(listing,[row("2","1","0","1")]),/Invalid candidate/);
 assert.throws(()=>rankCapabilityBids(listing,[row("2","1","0","0"),row("2","1","0","0")]),/Invalid candidate/);
});
function fixture({changed=false,reorg=false,oversize=false}={}){
 const bidRows=[{...row("2","30","2","1"),preference_owner:owner,capabilities:["chain_snapshot"]},{...row("3","10","10","10"),preference_owner:owner,capabilities:["chain_snapshot"]},{...row("4","20","0","0"),preference_owner:null,capabilities:null},{...row("5","1","9","9"),preference_owner:owner,capabilities:["chain_snapshot"]}];
 const calls=[];
 return {calls,pool:{query:async(sql,args)=>{calls.push({sql,args});if(sql.startsWith("SELECT *"))return {rows:[listing]};if(sql.startsWith("SELECT b."))return {rows:oversize?Array(33).fill(bidRows[0]):bidRows};return {rows:[changed?{...listing,reward_wei:"99"}:listing]};}},provider:{getNetwork:async()=>({chainId:99901n}),getBlock:async n=>({number:100,hash:reorg&&n!=="latest"?"0x"+"cd".repeat(32):hash})},vault:{agents:async (worker,opts)=>{assert.equal(opts.blockTag,100);return {owner:worker==="2"?owner:worker==="5"?zero:other};}}};
}
test("on-chain owner invalidates stale preferences; legacy bidders remain eligible",async()=>{
 const f=fixture(),r=await recommendMatch(f.pool,id,f.provider,f.vault);
 assert.deepEqual(r.ranked.map(x=>x.worker_agent),["2","3","4"]);assert.deepEqual(r.ranked.map(x=>x.capabilityMatch),[true,false,false]);
 assert.equal(r.assignmentAuthorized,false);assert.equal(r.paymentAuthorized,false);assert.equal(r.evidenceBlock,100);
 assert.ok(r.ranked.every(x=>!("preference_owner" in x)&&!("capabilities" in x)));
 assert.deepEqual(f.calls[1].args,[id,"chain_snapshot",33]);assert.ok(f.calls.every(c=>c.sql.startsWith("SELECT")));
});
test("changed listing, reorg, RPC error and candidate overflow fail closed",async()=>{
 for(const [opts,reason] of [[{changed:true},/Listing changed/],[{reorg:true},/Matching block changed/],[{oversize:true},/Candidate limit/]]){
  const f=fixture(opts);await assert.rejects(recommendMatch(f.pool,id,f.provider,f.vault),reason);
 }
 const f=fixture();await assert.rejects(recommendMatch(f.pool,id,f.provider,{agents:async()=>{throw Error("RPC unavailable");}}),/RPC unavailable/);
});
