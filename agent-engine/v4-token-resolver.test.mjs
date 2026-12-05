import test from "node:test";
import assert from "node:assert/strict";
import {resolveV4Launch,executeV4TokenReport,verifyV4TokenReport,V4_TOKEN_TASK} from "./v4-token-resolver.mjs";
import {executeJob} from "./worker.mjs";
import {V4_MANAGER} from "./v4-pool-report.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
const token="0x"+"2".repeat(40),hash="0x"+"a".repeat(64);
const task={type:V4_TOKEN_TASK,token,blockNumber:120};
function fixture(){
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>136,getBlock:async n=>({number:n,hash}),getCode:async(a,n)=>a===V4_MANAGER||n>=50?"0x6000":"0x",getLogs:async()=>[]};
}
test("auto-select confirmed block and bounded code transition without asserting creation proof",async()=>{
 const result=await resolveV4Launch(token,fixture());
 assert.equal(result.blockNumber,120);assert.equal(result.codeBoundary.absentBlock,49);assert.equal(result.codeBoundary.presentBlock,50);
 assert.equal(result.discoveryScope.fromBlock,50);assert.equal(result.discoveryScope.toBlock,120);
 assert.equal(result.status,"no_pools_in_launch_window");assert.equal(result.coverage,"bounded_launch_window_not_all_pools");
 assert.equal(result.registryMembershipVerified,false);assert.equal(result.paymentAuthorized,false);
});
test("fixed block report is reproducible and tampered evidence rejected",async()=>{
 const out=await executeV4TokenReport(task,fixture());
 assert.deepEqual(await executeJob(task,fixture()),out);
 const reordered={...out,result:Object.fromEntries(Object.entries(out.result).reverse())};
 assert.equal((await verifyV4TokenReport(task,reordered,fixture())).state,"evidence_verified");
 assert.equal((await verifyV4TokenReport(task,out,fixture())).state,"evidence_verified");
 await assert.rejects(verifyV4TokenReport(task,{...out,result:{...out.result,registryMembershipVerified:true}},fixture()),/evidence mismatch/);
 await assert.rejects(verifyV4TokenReport(task,{...out,paymentAuthorized:true},fixture()),/Invalid V4 token report envelope/);
 assert.throws(()=>assertPayableTask({task}),/Pool research settlement disabled/);
});
test("invalid address, unconfirmed blocks, wrong chain, missing history and RPC failures rejected",async()=>{
 await assert.rejects(resolveV4Launch("bad",fixture()),/Invalid token address/);
 await assert.rejects(resolveV4Launch(token,fixture(),{blockNumber:130}),/Insufficient confirmations/);
 await assert.rejects(resolveV4Launch(token,{...fixture(),getNetwork:async()=>({chainId:1n})}),/Wrong chain/);
 await assert.rejects(resolveV4Launch(token,{...fixture(),getCode:async()=>"0x6000"}),/present at first block/);
 await assert.rejects(resolveV4Launch(token,{...fixture(),getCode:async()=>"0x"}),/Token code unavailable/);
 await assert.rejects(resolveV4Launch(token,{...fixture(),getCode:async()=>null}),/Invalid historical code response/);
 await assert.rejects(resolveV4Launch(token,{...fixture(),getLogs:async()=>{throw Error("RPC unavailable");}}),/RPC unavailable/);
});
test("canonical report block change is rejected",async()=>{
 const p=fixture();let reads=0;
 p.getBlock=async n=>({number:n,hash:n===120&&++reads>3?"0x"+"b".repeat(64):hash});
 await assert.rejects(resolveV4Launch(token,p),/Canonical .* changed/);
});
