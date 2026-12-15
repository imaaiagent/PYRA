import test from "node:test";
import assert from "node:assert/strict";
import {ownerJobDiscovery} from "./owner-job-discovery.mjs";
const owner="0x"+"11".repeat(20),other="0x"+"22".repeat(20),id="10000000-0000-4000-8000-000000000001",now=Date.now();
function fixture(){
 const state={owner,capabilities:["chain_snapshot"],queries:[],reads:0};
 const listing={id,payer_agent:"2",reward_wei:"1000",task_type:"chain_snapshot",expires_at:new Date(now+60000)};
 state.rows=[listing,{...listing,payer_agent:"1"},{...listing,task_type:"other"},{...listing,expires_at:new Date(now-1)},{...listing,reward_wei:"0"}];
 const args={agentId:"1",owner,runtime:{config:{enabled:true}},now,provider:{getNetwork:async()=>({chainId:4663n})},vault:{agents:async()=>{state.reads++;return {owner:state.owner};}},pool:{query:async(sql,params)=>{assert.match(sql,/^SELECT /);assert.deepEqual(params,["1",owner]);state.queries.push(sql);if(sql.startsWith("SELECT capabilities"))return {rows:[{capabilities:state.capabilities}]};assert.match(sql,/NOT EXISTS.*market_bids/);assert.match(sql,/p.capabilities \? 'chain_snapshot'/);assert.match(sql,/LIMIT 10/);return {rows:state.rows};}}};
 return {state,args};
}
test("matches only eligible open task types, excludes own agent and existing bids in SQL, no writes",async()=>{const f=fixture(),r=await ownerJobDiscovery(f.args);assert.equal(r.status,"matches_found");assert.equal(r.candidates.length,1);assert.equal(r.candidates[0].funding,"not_verified");assert.equal(r.paymentAuthorized,false);assert.equal(r.biddingAuthorized,false);assert.equal(f.state.reads,2);});
test("inactive runtime and missing capability do not discover jobs",async()=>{const f=fixture();f.args.runtime.config.enabled=false;assert.equal((await ownerJobDiscovery(f.args)).status,"runtime_inactive");assert.equal(f.state.queries.length,0);f.args.runtime.config.enabled=true;f.state.capabilities=[];assert.equal((await ownerJobDiscovery(f.args)).status,"capability_required");assert.equal(f.state.queries.length,1);});
test("owner mismatch, changed owner and wrong chain fail closed",async()=>{let f=fixture();f.state.owner=other;await assert.rejects(ownerJobDiscovery(f.args),/Current owner/);assert.equal(f.state.queries.length,0);f=fixture();f.args.vault.agents=async()=>({owner:++f.state.reads===1?owner:other});await assert.rejects(ownerJobDiscovery(f.args),/Current owner/);f=fixture();f.args.provider.getNetwork=async()=>({chainId:1n});await assert.rejects(ownerJobDiscovery(f.args),/Invalid agent or chain/);});
test("empty matching result is not evidence of no jobs in entire market",async()=>{const f=fixture();f.state.rows=[];assert.equal((await ownerJobDiscovery(f.args)).status,"no_matches");});
