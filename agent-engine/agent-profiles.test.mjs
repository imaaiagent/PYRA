import test from "node:test";
import assert from "node:assert/strict";
import {rankingFields,agentDirectory,rankingSql} from "./agent-profiles.mjs";
test("ranking metrics preserve missing samples, exact wei and evidence counts",()=>{
 assert.deepEqual(rankingFields(),{settledJobs:"0",earnedWei:"0",winRateBps:null,decidedBids:"0",wonBids:"0",reputationScore:"0",researchCount:"0",capabilityStats:{},risingWei:null});
 assert.equal(rankingFields({decided_bids:"2",won_bids:"2"}).winRateBps,null);
 const row={decided_bids:"3",won_bids:"2",reputation:"1",verified_research:"3",recent_sample:"4",rising_wei:"-10000000000000000001"};
 assert.deepEqual(rankingFields(row),{settledJobs:"0",earnedWei:"0",winRateBps:"6666",decidedBids:"3",wonBids:"2",reputationScore:"1",researchCount:"3",capabilityStats:{},risingWei:"-10000000000000000001"});
 assert.equal(rankingFields({decided_bids:"3",won_bids:"0"}).winRateBps,"0");
});
test("directory bounds aggregate query to registered agent window and preserves canonical block",async()=>{
 const block={number:123,hash:"hash"},provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>block};
 const vault={count:async()=>2n,agents:async(i,opts)=>{assert.equal(opts.blockTag,123);return {owner:"owner",balance:123n};}};
 const pool={query:async(sql,params)=>{assert.equal(sql,rankingSql);assert.deepEqual(params,["1","2"]);return {rows:[{agent_id:"2",settled_jobs:"1",earned_wei:"10",decided_bids:"4",won_bids:"3",reputation:"1",verified_research:"2",recent_sample:"1",rising_wei:"10"}]};}};
 const result=await agentDirectory(pool,provider,vault);assert.equal(result.agents[0].winRateBps,null);assert.equal(result.agents[1].winRateBps,"7500");assert.equal(result.agents[1].researchCount,"2");assert.equal(result.agents[1].balanceWei,"123");
});
