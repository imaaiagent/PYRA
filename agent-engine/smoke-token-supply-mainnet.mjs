import {PacedProvider} from "./smoke-paced-rpc.mjs";
import assert from "node:assert/strict";
import {formatUnits} from "ethers";
import {executeJob} from "./worker.mjs";
import {verifyTokenSupplyReport} from "./token-supply-report.mjs";
// Public contract fixture, not a wallet. No signer, payment, or database.
const token="0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610";
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 assert.equal((await worker.getNetwork()).chainId,99901n);
 const head=await worker.getBlockNumber();
 const task={type:"token_supply_report",token,blockNumber:head-16};
 const report=await executeJob(task,worker);
 const result=report.result;
 const evidence=await verifyTokenSupplyReport(task,report,verifier);
 assert.equal(evidence.state,"evidence_verified");
 assert.equal(evidence.resultDigest,report.digest);
 assert.equal(report.paymentAuthorized,false);
 assert.equal(evidence.paymentAuthorized,false);
 assert.match(result.totalSupplyRaw,/^(0|[1-9][0-9]*)$/);
 assert.match(result.contractCodeSha256,/^[a-f0-9]{64}$/);
 await assert.rejects(verifyTokenSupplyReport(task,{...report,result:{...result,totalSupplyRaw:String(BigInt(result.totalSupplyRaw)+1n)}},verifier),/evidence mismatch/);
 await assert.rejects(verifyTokenSupplyReport(task,{...report,paymentAuthorized:true},verifier),/Invalid token report envelope/);
 console.log("PASS mainnet token supply report",JSON.stringify({...result,totalSupply:result.decimals===null||result.decimals>80?null:formatUnits(BigInt(result.totalSupplyRaw),result.decimals),digest:report.digest,paymentAuthorized:false}));
}finally{worker.destroy();verifier.destroy();}
