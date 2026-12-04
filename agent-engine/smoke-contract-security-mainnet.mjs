import assert from "node:assert/strict";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {executeSecurityReport,verifySecurityReport,SECURITY_TASK} from "./contract-security-report.mjs";
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 const task={type:SECURITY_TASK,contract:"0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610",blockNumber:await worker.getBlockNumber()-16};
 const out=await executeSecurityReport(task,worker);
 const evidence=await verifySecurityReport(task,out,verifier);
 assert.equal(evidence.resultDigest,out.digest);
 assert.equal(out.result.auditStatus,"not_a_security_audit");
 assert.ok(out.result.runtimeCodeBytes>0);
 assert.equal(out.paymentAuthorized,false);
 assert.equal(evidence.paymentAuthorized,false);
 console.log("PASS mainnet contract security observations",JSON.stringify({...out.result,digest:out.digest}));
}finally{worker.destroy();verifier.destroy();}
