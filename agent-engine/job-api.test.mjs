import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {approvalMessage,approveJob} from "./job-api.mjs";
const owner=Wallet.createRandom();
const job={id:"00000000-0000-4000-8000-000000000001",payer_agent:"1",worker_agent:"2",reward_wei:"1000",task:{type:"chain_snapshot"},result:{digest:"abc"},status:"pending"};
const provider={getNetwork:async()=>({chainId:99901n})};
const vault={agents:async()=>({owner:owner.address})};
function fixture(row=job){
 const queries=[];
 const pool={connect:async()=>({query:async(sql)=>{queries.push(sql);return {rows:sql.startsWith("SELECT")?[row]:[]};},release(){}})};
 return {pool,queries};
}
test("owner approval commits",async()=>{
 const {pool,queries}=fixture();
 const signature=await owner.signMessage(approvalMessage(job));
 assert.equal((await approveJob(pool,vault,provider,job.id,signature)).status,"approved");
 assert.ok(queries.includes("COMMIT"));
});
test("wrong signer cannot approve",async()=>{
 const {pool,queries}=fixture();
 const signature=await Wallet.createRandom().signMessage(approvalMessage(job));
 await assert.rejects(approveJob(pool,vault,provider,job.id,signature),/Owner signature/);
 assert.ok(queries.includes("ROLLBACK"));
 assert.ok(!queries.some(q=>q.startsWith("UPDATE")));
});
test("changed reward invalidates signature",async()=>{
 const {pool}=fixture({...job,reward_wei:"2000"});
 await assert.rejects(approveJob(pool,vault,provider,job.id,await owner.signMessage(approvalMessage(job))),/Owner signature/);
});
test("already approved job cannot be approved again",async()=>{
 const {pool}=fixture({...job,status:"approved"});
 await assert.rejects(approveJob(pool,vault,provider,job.id,await owner.signMessage(approvalMessage(job))),/Job not ready/);
});

test("missing and unknown task types cannot authorize settlement",async()=>{
 for(const task of [undefined,{type:"unknown"},{type:"abi_codec_development"}]){
  const row={...job,task}, {pool,queries}=fixture(row);
  assert.throws(()=>approvalMessage(row),/Unsupported settlement task|Development settlement disabled/);
  await assert.rejects(approveJob(pool,vault,provider,row.id,"invalid"),/Unsupported settlement task|Development settlement disabled/);
  assert.ok(queries.includes("ROLLBACK"));assert.ok(!queries.some(q=>q.startsWith("UPDATE")));
 }
});
