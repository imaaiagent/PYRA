import assert from "node:assert/strict";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {discoverV4Pools} from "./v4-pool-discovery.mjs";
import {executeTradingAnalysis,verifyTradingAnalysis,TRADING_ANALYSIS_TASK} from "./v4-trading-analysis.mjs";
const token="0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610";
const poolId="0xe50d57dffdd9ff44aa291c4542f5fd4df4da7e781c05e7c4844e546030b10be0";
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 const found=await discoverV4Pools({token,fromBlock:14136619,toBlock:14136868},worker);
 const candidate=found.pools.find(c=>c.task.poolId===poolId);
 assert.ok(candidate,"Known launch pool unavailable");
 const task={type:TRADING_ANALYSIS_TASK,pool:candidate.task,sampleCount:12,stepBlocks:10,fromBlock:14136619};
 const out=await executeTradingAnalysis(task,worker);
 const evidence=await verifyTradingAnalysis(task,out,verifier);
 const r=out.result,s=r.summary;
 assert.equal(evidence.resultDigest,out.digest);
 assert.ok(s.swapCount>0);
 assert.equal(s.forecast.evaluatedPredictions,6);
 assert.equal(s.tradeRecommendation,null);
 assert.equal(s.executionAuthorized,false);
 assert.equal(out.paymentAuthorized,false);
 console.log("PASS mainnet trading analysis",JSON.stringify({blockNumber:r.pool.blockNumber,blockHash:r.blockHash,poolId,summary:s,digest:out.digest,paymentAuthorized:false}));
}finally{worker.destroy();verifier.destroy();}
