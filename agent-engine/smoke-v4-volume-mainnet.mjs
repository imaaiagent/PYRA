import assert from "node:assert/strict";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {discoverV4Pools} from "./v4-pool-discovery.mjs";
import {executeV4VolumeReport,verifyV4VolumeReport,V4_VOLUME_TASK} from "./v4-swap-volume.mjs";
// Fixed, previously verified launch window for a public token fixture.
// No signer, funds, database or transactions.
const token="0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610";
const poolId="0xe50d57dffdd9ff44aa291c4542f5fd4df4da7e781c05e7c4844e546030b10be0";
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 const scope={token,fromBlock:14136619,toBlock:14136868};
 const found=await discoverV4Pools(scope,worker);
 const candidate=found.pools.find(c=>c.task.poolId===poolId);
 assert.ok(candidate,"Previously verified pool missing");
 const task={type:V4_VOLUME_TASK,pool:candidate.task,fromBlock:scope.fromBlock};
 const out=await executeV4VolumeReport(task,worker);
 const evidence=await verifyV4VolumeReport(task,out,verifier);
 const r=out.result;
 assert.equal(r.swapCount,r.buySwaps+r.sellSwaps+r.unclassifiedSwaps);
 assert.equal(BigInt(r.quoteVolumeRaw),BigInt(r.buyQuoteVolumeRaw)+BigInt(r.sellQuoteVolumeRaw));
 assert.ok(r.uniqueTransactions<=r.swapCount);
 assert.equal(evidence.resultDigest,out.digest);
 assert.equal(out.paymentAuthorized,false);
 await assert.rejects(verifyV4VolumeReport(task,{...out,paymentAuthorized:true},verifier),/Invalid volume envelope/);
 console.log("PASS mainnet V4 bounded volume",JSON.stringify({...r,digest:out.digest,nonzeroSample:r.buySwaps+r.sellSwaps>0}));
}finally{worker.destroy();verifier.destroy();}
