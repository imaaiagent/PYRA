import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {externalJobProposalMessage,submitExternalJobProposal} from "./external-job-proposals.mjs";
const owner=Wallet.createRandom(),other=Wallet.createRandom(),now=1800000000;
async function fixture({worker="1",status="pending",duplicate=false,conflict=false}={}){
 const input={agentId:"1",jobId:"12345678-1234-4234-8234-123456789abc",result:"Observed chain snapshot",expiresAt:now+120};
 input.signature=await owner.signMessage(externalJobProposalMessage(input));
 const calls=[];
 let digest;
 const client={query:async(sql,args)=>{
  calls.push(sql);
  if(sql.startsWith("SELECT owner FROM"))return {rows:[{owner:owner.address}]};
  if(sql.startsWith("SELECT worker_agent"))return {rows:[{worker_agent:worker,status}]};
  if(sql.startsWith("INSERT")){digest=args[4];return {rows:duplicate?[]:[{result_digest:digest}]};}
  if(sql.startsWith("SELECT owner,worker_agent"))return {rows:[{owner:owner.address.toLowerCase(),worker_agent:"1",result_digest:conflict?"bad":digest}]};
  return {rows:[]};
 },release(){}};
 return {calls,args:{pool:{connect:async()=>client},provider:{getNetwork:async()=>({chainId:99901n})},vault:{agents:async()=>({owner:owner.address})},input,now,env:{EXTERNAL_AGENT_ENABLED:"true",EXTERNAL_JOB_PROPOSALS_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner.address}}};
}
test("owner can submit bounded review-only proposal, never a payable result",async()=>{
 const f=await fixture(),r=await submitExternalJobProposal(f.args);
 assert.equal(r.state,"awaiting_review");assert.equal(r.paymentAuthorized,false);assert.match(r.resultDigest,/^[0-9a-f]{64}$/);
 assert.equal(f.calls.at(-1),"COMMIT");
 assert.equal(f.calls.filter(x=>/^(INSERT|UPDATE|DELETE)/.test(x)).length,1);
 assert.match(f.calls.find(x=>x.startsWith("INSERT")),/external_job_proposals/);
});
test("different worker and nonpending jobs reject and roll back",async()=>{
 for(const opts of [{worker:"2"},{status:"approved"}]){
 const f=await fixture(opts);await assert.rejects(submitExternalJobProposal(f.args),/Assigned pending job/);assert.equal(f.calls.at(-1),"ROLLBACK");assert.ok(!f.calls.some(x=>x.startsWith("INSERT")));
 }
});
test("identical duplicate is idempotent and conflicting proposal is rejected",async()=>{
 const f=await fixture({duplicate:true});assert.equal((await submitExternalJobProposal(f.args)).state,"awaiting_review");
 const g=await fixture({duplicate:true,conflict:true});await assert.rejects(submitExternalJobProposal(g.args),/Conflicting proposal/);assert.equal(g.calls.at(-1),"ROLLBACK");
});
test("disabled, expired, wrong owner and modified signed content fail before writing",async()=>{
 const f=await fixture();
 for(const patch of [{env:{}},{now:now+121},{vault:{agents:async()=>({owner:other.address})}},{input:{...f.args.input,result:"changed"}}]){
 await assert.rejects(submitExternalJobProposal({...f.args,...patch}));
 }
 assert.equal(f.calls.length,0);
 assert.throws(()=>externalJobProposalMessage({...f.args.input,result:"x".repeat(2049)}));
});
