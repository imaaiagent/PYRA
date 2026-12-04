import assert from "node:assert/strict";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {discoverV4Pools} from "./v4-pool-discovery.mjs";
import {executeForecastReport,evaluateForecastOutcome,FORECAST_TASK} from "./v4-forecast-report.mjs";
const token="0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610";
const poolId="0xe50d57dffdd9ff44aa291c4542f5fd4df4da7e781c05e7c4844e546030b10be0";
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 const found=await discoverV4Pools({token,fromBlock:14136619,toBlock:14136868},worker);
 const candidate=found.pools.find(c=>c.task.poolId===poolId);
 assert.ok(candidate,"Known launch pool unavailable");
 const task={type:FORECAST_TASK,pool:candidate.task,sampleCount:12,stepBlocks:10};
 const out=await executeForecastReport(task,worker);
 const r=out.result;
 const outcome=await evaluateForecastOutcome(task,out,verifier);
 assert.equal(r.samples.length,12);
 assert.equal(r.backtest.evaluatedPredictions,6);
 assert.equal(outcome.forecastDigest,out.digest);
 assert.equal(outcome.targetBlock,14136878);
 assert.equal(outcome.precommitmentVerified,false);
 assert.equal(r.paymentAuthorized,false);
 for(const metrics of [r.backtest.drift,r.backtest.baseline])assert.ok(metrics.maeLogBps>=0&&metrics.rmseLogBps>=0);
 console.log("PASS historical mainnet forecast replay",JSON.stringify({poolId,originBlock:r.pool.blockNumber,targetBlock:r.targetBlock,samples:r.samples.length,forecastLogReturnBps:r.forecastLogReturnBps,backtest:r.backtest,outcome,digest:out.digest,paymentAuthorized:false}));
}finally{worker.destroy();verifier.destroy();}
