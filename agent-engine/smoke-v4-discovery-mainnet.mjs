import assert from "node:assert/strict";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {resolveV4Launch,verifyV4TokenReport,V4_TOKEN_TASK} from "./v4-token-resolver.mjs";
import {createHash} from "node:crypto";
const token="0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610";
const candidateHook="0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec";
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 const result=await resolveV4Launch(token,worker);
 assert.equal(result.status,"launch_window_pools_found");
 assert.ok(result.reports.length>0);
 const task={type:V4_TOKEN_TASK,token,blockNumber:result.blockNumber};
 const digest=createHash("sha256").update(JSON.stringify(result)).digest("hex");
 const out={result,digest,paymentAuthorized:false};
 const evidence=await verifyV4TokenReport(task,out,verifier);
 assert.equal(evidence.resultDigest,digest);
 assert.equal(evidence.paymentAuthorized,false);
 assert.equal(result.registryMembershipVerified,false);
 const candidateMatches=result.reports.filter(x=>x.report.result.hooks===candidateHook).length;
 console.log("PASS mainnet V4 token resolver",JSON.stringify({result,digest,candidateMatches}));
}finally{worker.destroy();verifier.destroy();}
