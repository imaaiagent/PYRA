import test from "node:test";
import assert from "node:assert/strict";
import {runExternalTick,makeExternalTransport} from "./external-runner.mjs";
const token="nevo_"+"a".repeat(64),next="nevo_"+"b".repeat(64),id="12345678-1234-4234-8234-123456789abc",time=1800000200000;
function fixture({expiresAt=time/1000+7200,fail=false,worker="1",chain=99901n}={}){
 const saved=[],calls=[];
 const state={agentId:"1",token,expiresAt,pending:{}};
 const args={state,now:()=>time,save:async x=>saved.push(structuredClone(x)),provider:{getNetwork:async()=>({chainId:chain}),getBlock:async n=>n==="latest"?{number:111}:{number:n,timestamp:time/1000-10,hash:"0x"+"b".repeat(64)}},renew:async t=>{assert.equal(t,token);return {agentId:"1",token:next,expiresAt:time/1000+86400,paymentAuthorized:false};},call:async(t,name,a)=>{
 calls.push({t,name,a});
 if(name==="discover_jobs")return {agentId:"1",paymentAuthorized:false,jobs:[{id,worker_agent:worker,task_type:"chain_snapshot",status:"pending",created_at:new Date(time-20000).toISOString()}]};
 if(fail)throw Error("Uncertain submission");
 return {agentId:"1",jobId:id,state:"awaiting_review",paymentAuthorized:false};
 }};
 return {args,saved,calls};
}
test("runner saves exact canonical evidence before submitting and marks receipt",async()=>{
 const f=fixture(),r=await runExternalTick(f.args);
 assert.equal(r.submitted,1);assert.equal(f.saved.length,2);
 assert.equal(f.saved[0].pending[id].done,false);
 assert.equal(f.saved[1].pending[id].done,true);
 assert.equal(JSON.parse(f.calls[1].a.result).blockNumber,100);
 assert.equal(f.saved[0].pending[id].result,f.calls[1].a.result);
 const retry=fixture();assert.equal((await runExternalTick({...retry.args,state:r.state})).submitted,0);
});
test("uncertain submission retains exact evidence for an idempotent retry",async()=>{
 const f=fixture({fail:true});await assert.rejects(runExternalTick(f.args));
 const g=fixture();g.args.provider.getBlock=async()=>{throw Error("Must reuse evidence");};
 await runExternalTick({...g.args,state:f.saved[0]});
 assert.equal(g.calls[1].a.result,f.calls[1].a.result);
});
test("renewal persists new credential before using it",async()=>{
 const f=fixture({expiresAt:time/1000+120});await runExternalTick(f.args);
 assert.equal(f.saved[0].token,next);assert.ok(f.calls.every(c=>c.t===next));
});
test("foreign jobs skipped, wrong chain or expired credential denied",async()=>{
 const f=fixture({worker:"2"});assert.equal((await runExternalTick(f.args)).submitted,0);
 for(const opts of [{chain:1n},{expiresAt:time/1000-1}]){
 const g=fixture(opts);await assert.rejects(runExternalTick(g.args));assert.ok(!g.calls.some(c=>c.name==="submit_job_result"));
 }
});
test("transport forbids insecure origins and redirect following",async()=>{
 assert.throws(()=>makeExternalTransport("http://localhost"));
 const tr=makeExternalTransport("https://example.com",async(url,opt)=>{
 assert.equal(url.pathname,"/api/external/autonomy/rotate");assert.equal(opt.redirect,"error");assert.equal(opt.headers.Authorization,"Bearer "+token);
 return {ok:true,json:async()=>({token:next})};
 });
 assert.equal((await tr.renew(token)).token,next);
});
