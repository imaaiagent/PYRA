import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {verifyExternalSnapshot} from "./external-job-verification.mjs";
const block={number:100,hash:"0x"+"a".repeat(64),timestamp:1800000100};
function fixture(patch={}){
 const result={type:"chain_snapshot",chainId:99901,blockNumber:100,blockHash:block.hash,timestamp:block.timestamp,...patch};
 const result_text=JSON.stringify(result);
 const job={id:"job-1",worker_agent:"1",task:{type:"chain_snapshot"},status:"pending",created_at:new Date(1800000000*1000)};
 const proposal={job_id:job.id,worker_agent:"1",result_text,result_digest:createHash("sha256").update(result_text).digest("hex"),created_at:new Date(1800000200*1000)};
 const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async n=>n==="latest"?{number:111}:block};
 return {job,proposal,provider};
}
test("canonical confirmed evidence is verified without payment authorization",async()=>{
 const f=fixture(),r=await verifyExternalSnapshot(f);
 assert.equal(r.state,"evidence_verified");assert.equal(r.confirmations,12);assert.equal(r.paymentAuthorized,false);assert.equal(r.resultDigest,f.proposal.result_digest);
});
test("wrong hash, timestamp, chain, extra fields and invalid block numbers reject",async()=>{
 for(const patch of [{blockHash:"0x"+"b".repeat(64)},{timestamp:block.timestamp+1},{chainId:1},{paymentAuthorized:true},{blockNumber:0}]){
 await assert.rejects(verifyExternalSnapshot(fixture(patch)));
 }
});
test("insufficient confirmations, unavailable block and wrong network fail closed",async()=>{
 const f=fixture();
 await assert.rejects(verifyExternalSnapshot({...f,provider:{...f.provider,getBlock:async()=>({number:110})}}),/Insufficient/);
 await assert.rejects(verifyExternalSnapshot({...f,provider:{...f.provider,getBlock:async n=>n==="latest"?{number:111}:null}}),/Canonical/);
 await assert.rejects(verifyExternalSnapshot({...f,provider:{...f.provider,getNetwork:async()=>({chainId:1n})}}),/Wrong chain/);
});
test("tampered digest, different job, worker mismatch, nonpending and stale snapshot reject",async()=>{
 const f=fixture();
 for(const proposal of [{...f.proposal,result_digest:"bad"},{...f.proposal,job_id:"other"},{...f.proposal,worker_agent:"2"},{...f.proposal,created_at:new Date(1800000099*1000)}])await assert.rejects(verifyExternalSnapshot({...f,proposal}));
 for(const job of [{...f.job,status:"approved"},{...f.job,created_at:new Date(1800000101*1000)}])await assert.rejects(verifyExternalSnapshot({...f,job}));
});
