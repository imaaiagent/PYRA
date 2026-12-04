import assert from "node:assert/strict";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {executeIntelligenceReport,verifyIntelligenceReport,INTELLIGENCE_TASK} from "./market-intelligence-report.mjs";
// Known historical launch window with a nonzero swap; public infrastructure only.
const task={type:INTELLIGENCE_TASK,token:"0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610",blockNumber:14136868,holderAddresses:["0xe2e105d3f7209a9da11f83ccf3e7398a753823f1"]};
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 const out=await executeIntelligenceReport(task,worker),r=out.result;
 const evidence=await verifyIntelligenceReport(task,out,verifier);
 assert.equal(evidence.resultDigest,out.digest);
 assert.equal(r.sections.security.result.auditStatus,"not_a_security_audit");
 assert.ok(r.sections.markets.length>0);
 assert.ok(r.sections.markets.some(m=>m.volume.result.swapCount>0));
 assert.equal(r.availability.volume24h,"not_computed_requires_indexed_coverage");
 assert.equal(r.registryMembershipVerified,false);
 assert.equal(r.paymentAuthorized,false);
 console.log("PASS mainnet market intelligence",JSON.stringify({blockNumber:r.blockNumber,blockHash:r.blockHash,token:r.token,symbol:r.sections.supply.result.symbol,totalSupplyRaw:r.sections.supply.result.totalSupplyRaw,markets:r.sections.markets.map(m=>({poolId:m.poolId,priceStatus:m.state.result.priceStatus,swapCount:m.volume.result.swapCount,quoteVolumeRaw:m.volume.result.quoteVolumeRaw})),sampleShareBps:r.sections.holders.result.sampleShareBps,availability:r.availability,digest:out.digest,paymentAuthorized:false}));
}finally{worker.destroy();verifier.destroy();}
