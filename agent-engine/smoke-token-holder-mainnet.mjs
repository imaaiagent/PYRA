import assert from "node:assert/strict";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {executeHolderSample,verifyHolderSample,HOLDER_SAMPLE_TASK} from "./token-holder-sample.mjs";
// Public infrastructure addresses only; not a top-holder sample.
const token="0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610";
const addresses=["0xe2e105d3f7209a9da11f83ccf3e7398a753823f1","0xd22c2f4a5cc681397a37aa29fb8ad0ce23b661dd"];
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 const task={type:HOLDER_SAMPLE_TASK,token,addresses,blockNumber:await worker.getBlockNumber()-16};
 const out=await executeHolderSample(task,worker);
 const evidence=await verifyHolderSample(task,out,verifier);
 assert.equal(evidence.resultDigest,out.digest);
 assert.equal(out.result.holders.length,2);
 assert.equal(out.paymentAuthorized,false);
 assert.equal(BigInt(out.result.sampleBalanceRaw),out.result.holders.reduce((sum,h)=>sum+BigInt(h.balanceRaw),0n));
 console.log("PASS mainnet holder sample",JSON.stringify({...out.result,digest:out.digest}));
}finally{worker.destroy();verifier.destroy();}
