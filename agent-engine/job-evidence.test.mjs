import test from "node:test";
import assert from "node:assert/strict";
import {publishNativeResult,JOB_EVIDENCE_COLUMNS,JOB_EVIDENCE_JOINS} from "./job-evidence.mjs";
import {executeRegisteredTask} from "./capability-registry.mjs";
const job={id:"12345678-1234-4123-8123-123456789abc",task:{type:"chain_snapshot"}};
const block={number:100,hash:"0x"+"a".repeat(64),timestamp:1700000000};
const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>block};
function fixture(counts=[1,1]){
 const calls=[];
 return {calls,client:{query:async(sql,args)=>{calls.push({sql,args});return {rowCount:counts[calls.length-1]};}}};
}
test("native result and evidence bind to the same job and digest",async()=>{
 const out=await executeRegisteredTask(job.task,provider),f=fixture();
 const evidence=await publishNativeResult(f.client,job,out,provider);
 assert.equal(evidence.resultDigest,out.digest);assert.equal(evidence.paymentAuthorized,false);
 assert.equal(f.calls.length,2);assert.deepEqual(JSON.parse(f.calls[0].args[0]),out);
 assert.deepEqual(f.calls[1].args.slice(0,3),[job.id,job.task.type,out.digest]);
 assert.deepEqual(JSON.parse(f.calls[1].args[3]),evidence);
});
test("tampered output, canonical mismatch and payment authorization cause no writes",async()=>{
 const out=await executeRegisteredTask(job.task,provider),f=fixture();
 for(const bad of [{...out,digest:"b".repeat(64)},{...out,paymentAuthorized:true},{...out,result:{...out.result,timestamp:123}}])await assert.rejects(publishNativeResult(f.client,job,bad,provider));
 await assert.rejects(publishNativeResult(f.client,job,out,{...provider,getBlock:async()=>({...block,hash:"0x"+"b".repeat(64)})}),/Canonical snapshot mismatch/);
 await assert.rejects(publishNativeResult(f.client,job,out,provider,async()=>({state:"evidence_verified",taskType:"chain_snapshot",resultDigest:out.digest,paymentAuthorized:true})),/Native evidence mismatch/);
 assert.equal(f.calls.length,0);
});
test("lost claim or evidence insert fails so caller can roll back",async()=>{
 const out=await executeRegisteredTask(job.task,provider),lost=fixture([0]),failed=fixture([1,0]);
 await assert.rejects(publishNativeResult(lost.client,job,out,provider),/claim lost/);assert.equal(lost.calls.length,1);
 await assert.rejects(publishNativeResult(failed.client,job,out,provider),/write failed/);
});
test("shared SQL projects both evidence sources and digest bindings",()=>{
 assert.match(JOB_EVIDENCE_JOINS,/native_job_evidence/);assert.match(JOB_EVIDENCE_JOINS,/external_evidence_checks/);
 assert.ok(JOB_EVIDENCE_COLUMNS.includes("ne.result_digest=j.result->>'digest'"));
 assert.ok(JOB_EVIDENCE_COLUMNS.includes("ec.result_digest=ep.result_digest"));
 assert.ok(JOB_EVIDENCE_COLUMNS.includes("j.result->>'digest'=ec.result_digest"));
 assert.ok(JOB_EVIDENCE_COLUMNS.includes("'not_checked'"));
});
