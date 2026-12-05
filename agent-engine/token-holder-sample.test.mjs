import test from "node:test";
import assert from "node:assert/strict";
import {Interface} from "ethers";
import {HOLDER_SAMPLE_TASK,normalizeHolderTask,executeHolderSample,verifyHolderSample} from "./token-holder-sample.mjs";
import {executeJob} from "./worker.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
const a=c=>"0x"+c.repeat(40);
const task={type:HOLDER_SAMPLE_TASK,token:a("1"),blockNumber:100,addresses:[a("3"),a("2")]};
const abi=new Interface(["function name() view returns(string)","function symbol() view returns(string)","function decimals() view returns(uint8)","function totalSupply() view returns(uint256)","function balanceOf(address) view returns(uint256)"]);
function fixture(total=1000n,balances=[100n,250n]){
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>120,getBlock:async n=>({number:n,hash:"0x"+"a".repeat(64),timestamp:1700000000}),getCode:async()=>"0x6000",send:async(method,[call,tag])=>{
  assert.equal(method,"eth_call");assert.equal(call.to,task.token);assert.equal(tag,"0x64");
  const f=abi.getFunction(call.data.slice(0,10));
  const args=abi.decodeFunctionData(f,call.data);
  const values={name:"Test",symbol:"TEST",decimals:18,totalSupply:total};
  return abi.encodeFunctionResult(f,[f.name==="balanceOf"?balances[args[0].toLowerCase()===a("2")?0:1]:values[f.name]]);
 }};
}
test("canonical sampled balances and exact supply shares without claiming holder distribution",async()=>{
 const out=await executeHolderSample(task,fixture());
 assert.equal(out.result.sampleBalanceRaw,"350");assert.equal(out.result.sampleShareBps,"3500");
 assert.equal(out.result.holders[0].address,a("2"));assert.equal(out.result.holders[0].shareBps,"1000");
 assert.equal(out.result.coverage,"explicit_address_sample_not_holder_distribution");
 assert.equal(out.paymentAuthorized,false);
 assert.deepEqual(await executeJob(task,fixture()),out);
 assert.equal((await verifyHolderSample(task,out,fixture())).state,"evidence_verified");
 const reordered=JSON.parse(JSON.stringify(out,(k,v)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).reverse()):v));
 assert.equal((await verifyHolderSample(task,reordered,fixture())).state,"evidence_verified");
});
test("zero supply has undefined share and inconsistent balances rejected",async()=>{
 const out=await executeHolderSample(task,fixture(0n,[0n,0n]));assert.equal(out.result.sampleShareBps,null);
 await assert.rejects(executeHolderSample(task,fixture(100n,[70n,70n])),/Sample balances exceed/);
 await assert.rejects(executeHolderSample(task,fixture(100n,[101n,0n])),/Holder balance exceeds/);
});
test("duplicate addresses, malformed input, altered result and payment denied",async()=>{
 assert.throws(()=>normalizeHolderTask({...task,addresses:[a("2"),a("2")]}),/Duplicate/);
 assert.throws(()=>normalizeHolderTask({...task,addresses:[]}),/Invalid/);
 const out=await executeHolderSample(task,fixture());
 await assert.rejects(verifyHolderSample(task,{...out,result:{...out.result,sampleShareBps:"9999"}},fixture()),/evidence mismatch/);
 assert.throws(()=>assertPayableTask({task}),/Holder research settlement disabled/);
});
