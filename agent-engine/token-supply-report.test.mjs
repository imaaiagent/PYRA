import test from "node:test";
import assert from "node:assert/strict";
import {Interface} from "ethers";
import {executeTokenSupplyReport,verifyTokenSupplyReport,normalizeTokenSupplyTask} from "./token-supply-report.mjs";
import {executeJob} from "./worker.mjs";
const abi=new Interface(["function name() view returns(string)","function symbol() view returns(string)","function decimals() view returns(uint8)","function totalSupply() view returns(uint256)"]);
const task={type:"token_supply_report",token:"0x"+"ab".repeat(20),blockNumber:100};
const fixture=(overrides={})=>({
 getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>120,
 getBlock:async n=>({number:n,hash:"0x"+"a".repeat(64),timestamp:1700000000}),
 getCode:async (address,n)=>{assert.equal(address,task.token);assert.equal(n,100);return "0x6000";},
 send:async (method,[call,tag])=>{
  assert.equal(method,"eth_call");assert.equal(call.to,task.token);assert.equal(tag,"0x64");
  const name=abi.getFunction(call.data).name;
  if(overrides[name] instanceof Error)throw overrides[name];
  const defaults={name:"Sample token",symbol:"SAMPLE",decimals:18n,totalSupply:123456789123456789123456789n};
  return abi.encodeFunctionResult(name,[overrides[name]??defaults[name]]);
 }
});
test("exact raw supply, fixed block evidence and deterministic digest",async()=>{
 const out=await executeTokenSupplyReport(task,fixture());
 assert.equal(out.result.totalSupplyRaw,"123456789123456789123456789");
 assert.equal(out.result.decimals,18);assert.equal(out.result.symbol,"SAMPLE");
 assert.equal(out.paymentAuthorized,false);
 assert.equal((await executeJob(task,fixture())).digest,out.digest);
 assert.deepEqual(await verifyTokenSupplyReport(task,out,fixture()),{state:"evidence_verified",taskType:task.type,resultDigest:out.digest,paymentAuthorized:false});
});
test("missing or unsafe optional metadata remains unknown, no invented decimals",async()=>{
 const out=await executeTokenSupplyReport(task,fixture({name:Object.assign(new Error("execution reverted"),{code:"CALL_EXCEPTION"}),symbol:"BAD\u202e",decimals:Object.assign(new Error("execution reverted"),{code:"CALL_EXCEPTION"})}));
 assert.equal(out.result.name,null);assert.equal(out.result.symbol,null);assert.equal(out.result.decimals,null);
});
test("zero supply is valid, supply revert is not",async()=>{
 assert.equal((await executeTokenSupplyReport(task,fixture({totalSupply:0n}))).result.totalSupplyRaw,"0");
 await assert.rejects(executeTokenSupplyReport(task,fixture({totalSupply:Object.assign(new Error("execution reverted"),{code:"CALL_EXCEPTION"})})),/reverted/);
});
test("invalid task, wrong network, empty code and unconfirmed blocks rejected",async()=>{
 for(const invalid of [{...task,token:"0x"+"00".repeat(20)},{...task,blockNumber:0},{...task,extra:true},{...task,blockNumber:100.1},{...task,token:"bad"}])assert.throws(()=>normalizeTokenSupplyTask(invalid),/Invalid token supply task/);
 await assert.rejects(executeTokenSupplyReport(task,{...fixture(),getNetwork:async()=>({chainId:1n})}),/Wrong chain/);
 await assert.rejects(executeTokenSupplyReport(task,{...fixture(),getCode:async()=>"0x"}),/code unavailable/);
 await assert.rejects(executeTokenSupplyReport(task,{...fixture(),getBlockNumber:async()=>110}),/Insufficient confirmations/);
});
test("reject malformed supply response and changed canonical block",async()=>{
 const p=fixture(),send=p.send;
 p.send=async (method,args)=>args[0].data===abi.encodeFunctionData("totalSupply")?(await send(method,args))+"00":send(method,args);
 await assert.rejects(executeTokenSupplyReport(task,p),/Noncanonical/);
 const q=fixture(),get=q.getBlock;let calls=0;
 q.getBlock=async n=>({...await get(n),hash:"0x"+(++calls===1?"a":"b").repeat(64)});
 await assert.rejects(executeTokenSupplyReport(task,q),/Canonical block changed/);
});
test("reject altered results, digest, scope or payment flags",async()=>{
 const out=await executeTokenSupplyReport(task,fixture());
 await assert.rejects(verifyTokenSupplyReport(task,{...out,result:{...out.result,totalSupplyRaw:"1"}},fixture()),/evidence mismatch/);
 await assert.rejects(verifyTokenSupplyReport(task,{...out,digest:"0".repeat(64)},fixture()),/evidence mismatch/);
 await assert.rejects(verifyTokenSupplyReport(task,{...out,paymentAuthorized:true},fixture()),/Invalid token report envelope/);
 await assert.rejects(verifyTokenSupplyReport(task,out,fixture({totalSupply:1n})),/evidence mismatch/);
});

test("transient metadata RPC throttling is not treated as missing metadata",async()=>{
 const error=Object.assign(new Error("missing revert data"),{code:"CALL_EXCEPTION",info:{error:{code:-32017,message:"Rate Limit Exceeded"}}});
 await assert.rejects(executeTokenSupplyReport(task,fixture({name:error})),e=>e===error);
 await assert.rejects(executeTokenSupplyReport(task,fixture({decimals:error})),e=>e===error);
});
