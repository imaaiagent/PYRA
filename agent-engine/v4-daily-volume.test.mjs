import test from "node:test";
import assert from "node:assert/strict";
import {AbiCoder,Interface,keccak256} from "ethers";
import {V4_MANAGER,V4_STATE_VIEW} from "./v4-pool-report.mjs";
import {DAILY_VOLUME_TASK,planDailyVolume,dailyPageRange,readDailyPage,aggregateDailyPages,executeDailyVolumeReport,verifyDailyVolumeReport} from "./v4-daily-volume.mjs";
import {executeJob} from "./worker.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
const a=c=>"0x"+c.repeat(40),h=c=>"0x"+c.repeat(64);
const key={currency0:a("0"),currency1:a("2"),fee:8388608,tickSpacing:200,hooks:a("3")};
const poolId=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],Object.values(key)));
const pool={type:"v4_pool_report",...key,token:key.currency1,poolId,blockNumber:5000};
const task={type:DAILY_VOLUME_TASK,pool};
const abi=new Interface(["event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)","function poolManager() view returns(address)","function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)","function getLiquidity(bytes32) view returns(uint128)","function decimals() view returns(uint8)"]);
const log=(n,i,x,y,tx)=>({address:V4_MANAGER,removed:false,blockNumber:n,blockHash:h("a"),transactionHash:h(tx),index:i,...abi.encodeEventLog("Swap",[poolId,a("4"),x,y,2n**96n,100n,0,20000])});
const logs=[log(680,0,-99n,99n,"c"),log(681,0,-10n,20n,"d"),log(2681,0,15n,-30n,"e"),log(5000,0,-20n,40n,"f")];
// 20-second fixture blocks: exact 24h means 4320 blocks, with 680 excluded.
function fixture(input=logs){
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>5020,getBlock:async n=>({number:n,hash:h("a"),timestamp:1700000000+n*20}),getCode:async()=>"0x6000",
 getLogs:async f=>input.filter(l=>l.blockNumber>=f.fromBlock&&l.blockNumber<=f.toBlock),
 send:async(method,[call])=>{const f=abi.getFunction(call.data.slice(0,10));if(f.name==="decimals")return abi.encodeFunctionResult(f,[6]);assert.equal(call.to,V4_STATE_VIEW);return abi.encodeFunctionResult(f,f.name==="poolManager"?[V4_MANAGER]:f.name==="getSlot0"?[2n**96n,0,0,20000]:[100n]);}
 };
}
test("exact exclusive cutoff, inclusive end, no gaps or overlaps",async()=>{
 const p=fixture(),plan=await planDailyVolume(pool,p);
 assert.equal(plan.previous.number,680);assert.equal(plan.first.number,681);assert.equal(plan.pageCount,3);assert.equal(plan.last.timestamp-plan.cutoffExclusive,86400);
 assert.deepEqual(Array.from({length:3},(_,i)=>dailyPageRange(plan,i)).map(x=>[x.fromBlock,x.toBlock]),[[681,2680],[2681,4680],[4681,5000]]);
 const out=await executeDailyVolumeReport(task,p);
 assert.equal(out.result.swapCount,3);assert.equal(out.result.buySwaps,2);assert.equal(out.result.sellSwaps,1);
 assert.equal(out.result.quoteVolumeRaw,"45");assert.equal(out.result.tokenVolumeRaw,"90");assert.equal(out.result.uniqueTransactions,3);
 assert.equal(out.paymentAuthorized,false);assert.deepEqual(await executeJob(task,fixture()),out);
 assert.equal((await verifyDailyVolumeReport(task,out,fixture())).state,"evidence_verified");
});
test("unique transaction count deduplicates multiple swaps in one transaction",async()=>{
 const p=fixture([log(681,0,-10n,20n,"d"),log(681,1,-20n,40n,"d")]);
 const out=await executeDailyVolumeReport(task,p);assert.equal(out.result.swapCount,2);assert.equal(out.result.uniqueTransactions,1);
});
test("partial, reordered and duplicate pages fail closed",async()=>{
 const p=fixture(),plan=await planDailyVolume(pool,p);
 const pages=await Promise.all([0,1,2].map(i=>readDailyPage(plan,i,p)));
 assert.throws(()=>aggregateDailyPages(plan,pages.slice(0,2)),/Incomplete/);
 assert.throws(()=>aggregateDailyPages(plan,[pages[1],pages[0],pages[2]]),/Invalid daily page/);
 assert.throws(()=>aggregateDailyPages(plan,[{...pages[0],events:[...pages[0].events,...pages[0].events]},...pages.slice(1)]),/Duplicate/);
 await assert.rejects(executeDailyVolumeReport(task,p,{maxPages:2}),/indexed or explicitly budgeted/);
});
test("no incomplete history or payment and reject modified result",async()=>{
 const p=fixture(),out=await executeDailyVolumeReport(task,p);
 await assert.rejects(planDailyVolume({...pool,blockNumber:1000},p),/Full 24-hour history unavailable/);
 await assert.rejects(verifyDailyVolumeReport(task,{...out,result:{...out.result,swapCount:100}},p),/evidence mismatch/);
 assert.throws(()=>assertPayableTask({task}),/Pool research settlement disabled/);
});
