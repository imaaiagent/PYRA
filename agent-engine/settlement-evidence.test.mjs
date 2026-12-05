import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {assertExternalResultBinding,assertCurrentPaymentOperator,recheckPayableEvidence} from "./settlement-evidence.mjs";
import {executeRegisteredTask} from "./capability-registry.mjs";
const block={number:100,hash:"0x"+"a".repeat(64),timestamp:1700000000};
const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async n=>n==="latest"?{...block,number:120}:block};
const task={type:"chain_snapshot"};
const id="12345678-1234-4123-8123-123456789abc";
const client=proposal=>({query:async(sql,args)=>{assert.match(sql,/FOR UPDATE/);assert.deepEqual(args,[id]);return {rows:proposal?[proposal]:[]};}});
async function fixture(){
 const result=await executeRegisteredTask(task,{...provider,getBlock:async()=>block});
 return {id,task,result,status:"approved",worker_agent:"2",created_at:new Date((block.timestamp-1)*1000)};
}
test("native settlement requires canonical evidence and twelve confirmations",async()=>{
 const job=await fixture();
 assert.equal((await recheckPayableEvidence({client:client(),provider,job})).resultDigest,job.result.digest);
 await assert.rejects(recheckPayableEvidence({client:client(),provider:{...provider,getBlock:async n=>n==="latest"?{...block,number:110}:block},job}),/Insufficient settlement confirmations/);
 await assert.rejects(recheckPayableEvidence({client:client(),provider:{...provider,getBlock:async()=>({...block,hash:"0x"+"b".repeat(64)})},job}),/Canonical snapshot mismatch/);
 await assert.rejects(recheckPayableEvidence({client:client(),provider,job:{...job,task:{type:"market_intelligence_report"}}}),/settlement disabled/);
});
test("external evidence binds actual payload, not only a copied digest or key order",async()=>{
 const job=await fixture(),r=job.result.result;
 const text=JSON.stringify({timestamp:r.timestamp,blockHash:r.blockHash,blockNumber:r.blockNumber,chainId:r.chainId,type:r.type});
 const digest=createHash("sha256").update(text).digest("hex");
 const proposal={job_id:id,worker_agent:"2",result_text:text,result_digest:digest,created_at:new Date((block.timestamp+1)*1000)};
 job.result.digest=digest;
 assert.doesNotThrow(()=>assertExternalResultBinding(job,proposal));
 assert.equal((await recheckPayableEvidence({client:client(proposal),provider,job})).confirmations,21);
 const altered={...job,result:{...job.result,result:{...r,timestamp:r.timestamp+1}}};
 assert.throws(()=>assertExternalResultBinding(altered,proposal),/binding mismatch/);
 await assert.rejects(recheckPayableEvidence({client:client(proposal),provider,job:altered}),/binding mismatch/);
 assert.throws(()=>assertExternalResultBinding({...job,result:{...job.result,paymentAuthorized:true}},proposal),/binding mismatch/);
});
test("operator must be distinct from current owner and match vault operator",()=>{
 const owner="0x"+"1".repeat(40),operator="0x"+"2".repeat(40);
 assert.doesNotThrow(()=>assertCurrentPaymentOperator({owner,operator},operator));
 assert.throws(()=>assertCurrentPaymentOperator({owner,operator},"0x"+"3".repeat(40)),/Current payment operator/);
 assert.throws(()=>assertCurrentPaymentOperator({owner,operator:owner},owner),/Current payment operator/);
});
