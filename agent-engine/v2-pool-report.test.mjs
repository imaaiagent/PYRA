import test from "node:test";
import assert from "node:assert/strict";
import {Interface} from "ethers";
import {executePoolReport,verifyPoolReport,normalizePoolTask} from "./v2-pool-report.mjs";
import {executeJob} from "./worker.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
import {creationMessage} from "./signed-jobs.mjs";
const a=c=>"0x"+c.repeat(40);
const task={type:"v2_pool_report",factory:a("1"),pool:a("2"),token:a("3"),quoteToken:a("4"),blockNumber:100};
const options={trustedFactories:[task.factory]};
const abi=new Interface(["function factory() view returns(address)","function token0() view returns(address)","function token1() view returns(address)","function getPair(address,address) view returns(address)","function getReserves() view returns(uint112,uint112,uint32)","function decimals() view returns(uint8)","function balanceOf(address) view returns(uint256)"]);
function fixture({reverse=false,empty=false,mismatch=false,wrongPair=false,wrongFactory=false}={}){
 const tr=empty?0n:200n*10n**18n,qr=500n*10n**6n;
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>120,getBlock:async n=>({number:n,hash:"0x"+"a".repeat(64),timestamp:1700000000}),getCode:async()=> "0x6000",
 send:async (method,[call,tag])=>{
  assert.equal(method,"eth_call");assert.equal(tag,"0x64");
  const f=abi.getFunction(call.data.slice(0,10));
  assert.ok(f,"Unexpected ABI selector");
  const args=abi.decodeFunctionData(f,call.data);
  let v;
  switch(f.name){
   case "factory":assert.equal(call.to,task.pool);v=[wrongFactory?a("5"):task.factory];break;
   case "token0":v=[reverse?task.quoteToken:task.token];break;
   case "token1":v=[reverse?task.token:task.quoteToken];break;
   case "getPair":assert.equal(call.to,task.factory);assert.equal(args[0].toLowerCase(),task.token);assert.equal(args[1].toLowerCase(),task.quoteToken);v=[wrongPair?a("5"):task.pool];break;
   case "getReserves":v=[...(reverse?[qr,tr]:[tr,qr]),1700000000n];break;
   case "decimals":v=[call.to===task.token?18n:6n];break;
   case "balanceOf":assert.equal(args[0].toLowerCase(),task.pool);v=[call.to===task.token?tr+(mismatch?1n:0n):qr];break;
   default:throw Error("Unexpected method");
  }
  return abi.encodeFunctionResult(f,v);
 }};
}
test("decimal-adjusted exact quote price and reserve evidence",async()=>{
 const out=await executePoolReport(task,fixture(),options);
 assert.equal(out.result.priceNumerator,"5");assert.equal(out.result.priceDenominator,"2");
 assert.equal(out.result.priceStatus,"available");
 assert.equal(out.result.tokenReserveRaw,String(200n*10n**18n));assert.equal(out.result.quoteReserveRaw,"500000000");
 assert.equal(out.paymentAuthorized,false);
 assert.deepEqual(await executeJob(task,fixture(),options),out);
 assert.equal((await verifyPoolReport(task,out,fixture(),options)).state,"evidence_verified");
 assert.equal((await executePoolReport(task,fixture({reverse:true}),options)).digest,out.digest);
});
test("unknown factory, mismatched pair and invalid tasks fail closed",async()=>{
 await assert.rejects(executePoolReport(task,fixture()),/Untrusted pool factory/);
 await assert.rejects(executePoolReport(task,fixture({wrongPair:true}),options),/Pool identity mismatch/);
 await assert.rejects(executePoolReport(task,fixture({wrongFactory:true}),options),/Pool identity mismatch/);
 for(const t of [{...task,token:task.quoteToken},{...task,pool:a("0")},{...task,blockNumber:0},{...task,extra:true}])assert.throws(()=>normalizePoolTask(t),/Invalid pool report task/);
});
test("empty pool or reserve mismatch has no quote price",async()=>{
 for(const [flag,status] of [["empty","empty_reserves"],["mismatch","reserve_balance_mismatch"]]){
  const out=await executePoolReport(task,fixture({[flag]:true}),options);
  assert.equal(out.result.priceStatus,status);assert.equal(out.result.priceNumerator,null);assert.equal(out.result.priceDenominator,null);
 }
});
test("wrong chain, unconfirmed block, absent code, and reorg rejected",async()=>{
 await assert.rejects(executePoolReport(task,{...fixture(),getNetwork:async()=>({chainId:1n})},options),/Wrong chain/);
 await assert.rejects(executePoolReport(task,{...fixture(),getBlockNumber:async()=>110},options),/Insufficient confirmations/);
 await assert.rejects(executePoolReport(task,{...fixture(),getCode:async()=>"0x"},options),/Contract code unavailable/);
 const p=fixture(),get=p.getBlock;let i=0;p.getBlock=async n=>({...await get(n),hash:"0x"+(++i===1?"a":"b").repeat(64)});
 await assert.rejects(executePoolReport(task,p,options),/Canonical block changed/);
});
test("tampered evidence and payment flag rejected",async()=>{
 const out=await executePoolReport(task,fixture(),options);
 await assert.rejects(verifyPoolReport(task,{...out,result:{...out.result,priceNumerator:"1"}},fixture(),options),/evidence mismatch/);
 await assert.rejects(verifyPoolReport(task,{...out,paymentAuthorized:true},fixture(),options),/Invalid pool report envelope/);
 await assert.rejects(verifyPoolReport(task,out,fixture({mismatch:true}),options),/evidence mismatch/);
});

test("pool research is neither admitted as a signed job nor eligible for payment",()=>{
 assert.throws(()=>assertPayableTask({task}),/Pool research settlement disabled/);
 assert.throws(()=>creationMessage({id:"12345678-1234-4123-8123-123456789abc",payer:"1",worker:"2",rewardWei:"10",expiresAt:1200,task}),/Invalid job/);
});
