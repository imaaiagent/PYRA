import test from "node:test";
import assert from "node:assert/strict";
import {AbiCoder,Interface,keccak256} from "ethers";
import {V4_MANAGER,V4_STATE_VIEW,normalizeV4Task,executeV4Report,verifyV4Report,readV4State} from "./v4-pool-report.mjs";
import {executeJob} from "./worker.mjs";
import {creationMessage} from "./signed-jobs.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
const a=c=>"0x"+c.repeat(40);
const key={currency0:a("0"),currency1:a("2"),fee:8388608,tickSpacing:200,hooks:a("3")};
const poolId=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],Object.values(key)));
const task={type:"v4_pool_report",...key,poolId,token:key.currency0,blockNumber:100};
const abi=new Interface(["function poolManager() view returns(address)","function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)","function getLiquidity(bytes32) view returns(uint128)","function decimals() view returns(uint8)"]);
function fixture({manager=V4_MANAGER,sqrt=2n**96n,liquidity=100n,decimals=6n}={}){
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>120,getCode:async()=> "0x6000",getBlock:async n=>({number:n,hash:"0x"+"a".repeat(64),timestamp:1700000000}),send:async(method,[call,tag])=>{
  assert.equal(method,"eth_call");assert.equal(tag,"0x64");
  const f=abi.getFunction(call.data.slice(0,10));assert.ok(f);
  const args=abi.decodeFunctionData(f,call.data);
  if(f.name==="decimals"){assert.equal(call.to,key.currency1);return abi.encodeFunctionResult(f,[decimals]);}
  assert.equal(call.to,V4_STATE_VIEW);
  if(f.name==="poolManager")return abi.encodeFunctionResult(f,[manager]);
  assert.equal(args[0],poolId);
  return abi.encodeFunctionResult(f,f.name==="getSlot0"?[sqrt,0,0,10000]:[liquidity]);
 }};
}
test("verified key, native decimals, exact quote and inverse direction",async()=>{
 const out=await executeV4Report(task,fixture());
 assert.equal(out.result.priceNumerator,"1000000000000");assert.equal(out.result.priceDenominator,"1");assert.equal(out.result.activeLiquidityRaw,"100");assert.equal(out.result.currency0Decimals,18);assert.equal(out.result.currency1Decimals,6);
 assert.equal(out.result.liquidityKind,"active_concentrated_liquidity_not_tvl");assert.equal(out.paymentAuthorized,false);
 const inverse=await executeV4Report({...task,token:key.currency1},fixture());assert.equal(inverse.result.priceNumerator,"1");assert.equal(inverse.result.priceDenominator,"1000000000000");
 const double=await executeV4Report(task,fixture({sqrt:2n**97n}));assert.equal(double.result.priceNumerator,"4000000000000");
 assert.deepEqual(await executeJob(task,fixture()),out);assert.equal((await verifyV4Report(task,out,fixture())).state,"evidence_verified");
});
test("reject invalid pool keys and wrong deployment",async()=>{
 for(const patch of [{fee:20000},{tickSpacing:1},{token:a("5")},{currency0:key.currency1},{extra:true}])assert.throws(()=>normalizeV4Task({...task,...patch}));
 await assert.rejects(executeV4Report(task,fixture({manager:a("4")})),/manager mismatch/);
 await assert.rejects(readV4State(poolId,100,fixture({sqrt:0n})),/Uninitialized/);
});
test("zero active liquidity suppresses quote; bad chain, code and reorg fail closed",async()=>{
 const out=await executeV4Report(task,fixture({liquidity:0n}));assert.equal(out.result.priceStatus,"no_active_liquidity");assert.equal(out.result.priceNumerator,null);
 await assert.rejects(executeV4Report(task,{...fixture(),getNetwork:async()=>({chainId:1n})}),/Wrong chain/);
 await assert.rejects(executeV4Report(task,{...fixture(),getBlockNumber:async()=>110}),/Insufficient confirmations/);
 await assert.rejects(executeV4Report(task,{...fixture(),getCode:async()=>"0x"}),/Contract code unavailable/);
 let i=0;const p=fixture(),get=p.getBlock;p.getBlock=async n=>({...await get(n),hash:"0x"+(++i===1?"a":"b").repeat(64)});await assert.rejects(executeV4Report(task,p),/Canonical block changed/);
});
test("tampered report and payment paths rejected",async()=>{
 const out=await executeV4Report(task,fixture());
 await assert.rejects(verifyV4Report(task,{...out,result:{...out.result,priceNumerator:"1"}},fixture()),/evidence mismatch/);
 await assert.rejects(verifyV4Report(task,{...out,paymentAuthorized:true},fixture()),/Invalid V4 report envelope/);
 assert.throws(()=>assertPayableTask({task}),/Pool research settlement disabled/);
 assert.throws(()=>creationMessage({id:"12345678-1234-4123-8123-123456789abc",payer:"1",worker:"2",rewardWei:"10",expiresAt:1200,task}),/Invalid job/);
});
