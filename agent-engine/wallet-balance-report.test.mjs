import test from "node:test";
import {executeJob} from "./worker.mjs";
import assert from "node:assert/strict";
import {executeWalletBalanceReport,verifyWalletBalanceReport,normalizeWalletBalanceTask} from "./wallet-balance-report.mjs";
const task={type:"wallet_balance_report",address:"0x"+"ab".repeat(20),fromBlock:100,toBlock:120};
const fixture=()=>({
 getNetwork:async()=>({chainId:99901n}),
 getBlockNumber:async()=>140,
 getBlock:async n=>({number:n,hash:"0x"+n.toString(16).padStart(64,"0"),timestamp:1700000000+n}),
 getBalance:async (address,n)=>{assert.equal(address,task.address);return n===100?1000n:750n;}
});
test("reports exact signed net change and reproducible digest without payment",async()=>{
 const output=await executeWalletBalanceReport(task,fixture());
 assert.equal(output.result.startBalanceWei,"1000");assert.equal(output.result.endBalanceWei,"750");assert.equal(output.result.netChangeWei,"-250");
 assert.equal(output.paymentAuthorized,false);
 assert.equal(output.digest,(await executeWalletBalanceReport(task,fixture())).digest);
 assert.deepEqual(await verifyWalletBalanceReport(task,output,fixture()),{state:"evidence_verified",taskType:task.type,resultDigest:output.digest,paymentAuthorized:false});
});
test("rejects unsupported input, arbitrary parameters and unbounded ranges",()=>{
 for(const invalid of [{...task,fromBlock:0},{...task,toBlock:100},{...task,toBlock:5101},{...task,address:"bad"},{...task,type:"transfer"},{...task,extra:true},{...task,toBlock:120.5}])assert.throws(()=>normalizeWalletBalanceTask(invalid),/Invalid wallet balance task/);
});
test("fails closed on wrong chain, insufficient confirmations or historical RPC failure",async()=>{
 await assert.rejects(executeWalletBalanceReport(task,{...fixture(),getNetwork:async()=>({chainId:1n})}),/Wrong chain/);
 await assert.rejects(executeWalletBalanceReport(task,{...fixture(),getBlockNumber:async()=>130}),/Insufficient confirmations/);
 await assert.rejects(executeWalletBalanceReport(task,{...fixture(),getBalance:async()=>{throw Error("Archive data unavailable");}}),/Archive data unavailable/);
 await assert.rejects(executeWalletBalanceReport(task,{...fixture(),getBlock:async()=>null}),/Canonical block unavailable/);
});
test("rejects reorg while reading balances",async()=>{
 const p=fixture(),original=p.getBlock;let calls=0;
 p.getBlock=async n=>{const b=await original(n);if(++calls>2)b.hash="0x"+"f".repeat(64);return b;};
 await assert.rejects(executeWalletBalanceReport(task,p),/Canonical block changed/);
});
test("verifier rejects altered balances, different scope and payment flags",async()=>{
 const out=await executeWalletBalanceReport(task,fixture());
 await assert.rejects(verifyWalletBalanceReport(task,{...out,result:{...out.result,endBalanceWei:"999"}},fixture()),/evidence mismatch/);
 await assert.rejects(verifyWalletBalanceReport(task,{...out,paymentAuthorized:true},fixture()),/Invalid report envelope/);
 await assert.rejects(verifyWalletBalanceReport(task,{...out,digest:"0".repeat(64)},fixture()),/evidence mismatch/);
 await assert.rejects(verifyWalletBalanceReport({...task,toBlock:119},out,fixture()),/evidence mismatch/);
});

test("generic job executor dispatches the new read-only task",async()=>{assert.deepEqual(await executeJob(task,fixture()),await executeWalletBalanceReport(task,fixture()));});
