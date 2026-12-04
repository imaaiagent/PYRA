import test from "node:test";
import assert from "node:assert/strict";
import {AbiCoder,Interface,keccak256} from "ethers";
import {TRADING_ANALYSIS_TASK,normalizeTradingAnalysisTask,executeTradingAnalysis,verifyTradingAnalysis,summarizeTradingEvidence} from "./v4-trading-analysis.mjs";
import {V4_MANAGER,V4_STATE_VIEW} from "./v4-pool-report.mjs";
import {SWAP_TOPIC} from "./v4-swap-volume.mjs";
import {executeJob} from "./worker.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
const a=c=>"0x"+c.repeat(40),h=c=>"0x"+c.repeat(64);
const key={currency0:a("0"),currency1:a("2"),fee:8388608,tickSpacing:200,hooks:a("3")};
const poolId=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],Object.values(key)));
const task={type:TRADING_ANALYSIS_TASK,pool:{type:"v4_pool_report",...key,token:key.currency1,poolId,blockNumber:120},sampleCount:12,stepBlocks:2,fromBlock:100};
const abi=new Interface(["event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)","function poolManager() view returns(address)","function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)","function getLiquidity(bytes32) view returns(uint128)","function decimals() view returns(uint8)"]);
const log=(index,x,y)=>({address:V4_MANAGER,removed:false,blockNumber:105,blockHash:h("a"),transactionHash:h("b"),index,...abi.encodeEventLog("Swap",[poolId,a("4"),x,y,2n**96n,100n,0,20000])});
function fixture({empty=false}={}){
 const logs=empty?[]:[log(0,-30n,60n),log(1,10n,-20n)];
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>140,getBlock:async n=>({number:n,hash:h("a"),timestamp:1700000000+n}),getCode:async()=>"0x6000",
 getLogs:async f=>{assert.deepEqual(f.topics,[SWAP_TOPIC,poolId]);return logs.filter(l=>l.blockNumber>=f.fromBlock&&l.blockNumber<=f.toBlock);},
 send:async(method,[call,tag])=>{assert.equal(method,"eth_call");const n=Number(BigInt(tag));const f=abi.getFunction(call.data.slice(0,10));if(f.name==="decimals")return abi.encodeFunctionResult(f,[18]);assert.equal(call.to,V4_STATE_VIEW);return abi.encodeFunctionResult(f,f.name==="poolManager"?[V4_MANAGER]:f.name==="getSlot0"?[2n**96n*BigInt(n+100)/100n,0,0,20000]:[100n]);}
 };
}
test("combines pool, volume and forecasting at the same anchor",async()=>{
 const out=await executeTradingAnalysis(task,fixture()),s=out.result.summary;
 assert.equal(s.swapCount,2);assert.equal(s.uniqueTransactions,1);assert.equal(s.quoteVolumeRaw,"40");assert.equal(s.netBuyQuoteRaw,"20");assert.equal(s.buyQuoteShareBps,"7500");
 assert.equal(s.lpFeePips,20000);assert.equal(s.forecast.targetBlock,122);assert.equal(s.tradeRecommendation,null);assert.equal(s.executionAuthorized,false);assert.equal(out.paymentAuthorized,false);
 assert.ok(s.observations.includes("dynamic_lp_fee"));assert.ok(s.observations.includes("pool_has_hook_effects_not_modeled"));
 assert.deepEqual(await executeJob(task,fixture()),out);
 assert.equal((await verifyTradingAnalysis(task,out,fixture())).state,"evidence_verified");
});
test("empty activity is scoped and unknown execution costs stay null",async()=>{
 const out=await executeTradingAnalysis(task,fixture({empty:true}));const s=out.result.summary;
 assert.equal(s.buyQuoteShareBps,null);assert.equal(s.quoteVolumeRaw,"0");assert.ok(s.observations.includes("no_classified_quote_volume_in_window"));assert.equal(s.executionCosts.roundTripCost,null);
});
test("reject inconsistent totals, bad scope, RPC failure and modified evidence",async()=>{
 const out=await executeTradingAnalysis(task,fixture()),{state,volume,forecast}=out.result.sections;
 assert.throws(()=>summarizeTradingEvidence(state,{...volume,result:{...volume.result,quoteVolumeRaw:"999"}},forecast),/Inconsistent trading activity totals/);
 assert.throws(()=>normalizeTradingAnalysisTask({...task,fromBlock:121}),/Invalid analysis volume range/);
 await assert.rejects(executeTradingAnalysis(task,{...fixture(),getLogs:async()=>{throw Error("RPC unavailable");}}),/RPC unavailable/);
 await assert.rejects(verifyTradingAnalysis(task,{...out,result:{...out.result,summary:{...out.result.summary,executionAuthorized:true}}},fixture()),/evidence mismatch/);
 assert.throws(()=>assertPayableTask({task}),/Trading analysis settlement disabled/);
});
