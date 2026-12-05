import test from "node:test";
import assert from "node:assert/strict";
import {AbiCoder,Interface,keccak256} from "ethers";
import {V4_MANAGER,V4_STATE_VIEW} from "./v4-pool-report.mjs";
import {V4_VOLUME_TASK,SWAP_TOPIC,decodeSwap,summarizeSwaps,executeV4VolumeReport,verifyV4VolumeReport} from "./v4-swap-volume.mjs";
import {executeJob} from "./worker.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
const a=c=>"0x"+c.repeat(40),h=c=>"0x"+c.repeat(64);
const key={currency0:a("0"),currency1:a("2"),fee:8388608,tickSpacing:200,hooks:a("3")};
const poolId=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],Object.values(key)));
const task={type:V4_VOLUME_TASK,pool:{type:"v4_pool_report",...key,token:key.currency1,poolId,blockNumber:120},fromBlock:100};
const events=new Interface(["event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)"]);
const calls=new Interface(["function poolManager() view returns(address)","function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)","function getLiquidity(bytes32) view returns(uint128)","function decimals() view returns(uint8)"]);
const log=(index,x,y,tx="b")=>({address:V4_MANAGER,removed:false,blockNumber:105,blockHash:h("a"),transactionHash:h(tx),index,...events.encodeEventLog("Swap",[poolId,a("4"),x,y,2n**96n,100n,0,20000])});
const logs=[log(0,-10n,200n),log(1,15n,-300n),log(2,0n,0n,"c")];
function fixture(input=logs){
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>140,getBlock:async n=>({number:n,hash:h("a"),timestamp:1700000000+n}),getCode:async()=>"0x6000",
 getLogs:async f=>{assert.equal(f.address,V4_MANAGER);assert.deepEqual(f.topics,[SWAP_TOPIC,poolId]);return input.filter(l=>l.blockNumber>=f.fromBlock&&l.blockNumber<=f.toBlock);},
 send:async(method,[call,tag])=>{assert.equal(method,"eth_call");assert.equal(tag,"0x78");const f=calls.getFunction(call.data.slice(0,10));if(f.name==="decimals")return calls.encodeFunctionResult(f,[6]);assert.equal(call.to,V4_STATE_VIEW);return calls.encodeFunctionResult(f,f.name==="poolManager"?[V4_MANAGER]:f.name==="getSlot0"?[2n**96n,0,0,20000]:[100n]);}
 };
}
test("direction, gross volume, and swap count versus unique transaction count",async()=>{
 const out=await executeV4VolumeReport(task,fixture());
 assert.equal(out.result.buySwaps,1);assert.equal(out.result.sellSwaps,1);assert.equal(out.result.unclassifiedSwaps,1);
 assert.equal(out.result.swapCount,3);assert.equal(out.result.uniqueTransactions,2);
 assert.equal(out.result.tokenVolumeRaw,"500");assert.equal(out.result.quoteVolumeRaw,"25");
 assert.equal(out.result.buyQuoteVolumeRaw,"10");assert.equal(out.result.sellQuoteVolumeRaw,"15");
 assert.equal(out.result.tokenDecimals,6);assert.equal(out.result.quoteDecimals,18);
 assert.equal(out.paymentAuthorized,false);
 const inverse=summarizeSwaps(logs.map(l=>decodeSwap(l,poolId)),true);assert.equal(inverse.buyQuoteVolumeRaw,"300");
 assert.deepEqual(await executeJob(task,fixture()),out);
 assert.equal((await verifyV4VolumeReport(task,out,fixture())).state,"evidence_verified");
 const reordered=JSON.parse(JSON.stringify(out,(k,v)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).reverse()):v));
 assert.equal((await verifyV4VolumeReport(task,reordered,fixture())).state,"evidence_verified");
 assert.equal((await executeV4VolumeReport(task,fixture([...logs].reverse()))).digest,out.digest);
});
test("empty range is scoped zero, not global volume",async()=>{
 const out=await executeV4VolumeReport(task,fixture([]));assert.equal(out.result.swapCount,0);assert.equal(out.result.quoteVolumeRaw,"0");assert.equal(out.result.coverage,"single_pool_bounded_blocks");
});
test("reject invalid log, duplicate, wrong block and RPC failure",async()=>{
 for(const l of [{...logs[0],removed:true},{...logs[0],address:a("5")},{...logs[0],data:logs[0].data+"00"},{...logs[0],topics:[SWAP_TOPIC,h("f"),logs[0].topics[2]]}])assert.throws(()=>decodeSwap(l,poolId));
 await assert.rejects(executeV4VolumeReport(task,fixture([logs[0],logs[0]])),/Duplicate/);
 await assert.rejects(executeV4VolumeReport(task,fixture([{...logs[0],blockHash:h("f")}])),/Noncanonical swap block/);
 await assert.rejects(executeV4VolumeReport(task,{...fixture(),getLogs:async()=>{throw Error("RPC unavailable");}}),/RPC unavailable/);
 await assert.rejects(executeV4VolumeReport({...task,fromBlock:121},fixture()),/Volume range/);
});
test("reject tampered totals and payment eligibility",async()=>{
 const out=await executeV4VolumeReport(task,fixture());
 await assert.rejects(verifyV4VolumeReport(task,{...out,result:{...out.result,buySwaps:99}},fixture()),/evidence mismatch/);
 await assert.rejects(verifyV4VolumeReport(task,{...out,paymentAuthorized:true},fixture()),/Invalid volume envelope/);
 assert.throws(()=>assertPayableTask({task}),/Pool research settlement disabled/);
});
