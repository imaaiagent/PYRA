import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {createHash} from "node:crypto";
import {autonomyMessage,configureAutonomy,rotateAutonomyCredential,submitAutonomousResult} from "./external-autonomy.mjs";
const owner=Wallet.createRandom(),token="nevo_"+"a".repeat(64),now=1800000000;
const digest=createHash("sha256").update(token).digest("hex");
function fixture({policy=true,quota=true,worker="1",prior=null}={}){
 const calls=[];const c={release(){},async query(sql,args){calls.push({sql,args});
 if(sql.startsWith("SELECT p.agent_id"))return {rows:policy?[{agent_id:"1",owner:owner.address.toLowerCase(),max_submissions_per_day:2}]:[]};
 if(sql.startsWith("SELECT a.token_digest"))return {rows:[{token_digest:digest}]};
 if(sql.startsWith("SELECT worker_agent"))return {rows:[{worker_agent:worker,status:"pending",task_type:"chain_snapshot",result:null}]};
 if(sql.startsWith("SELECT owner,worker_agent"))return {rows:prior?[{owner:owner.address.toLowerCase(),worker_agent:"1",result_digest:prior}]:[]};
 if(sql.startsWith("INSERT INTO nevo_engine.external_autonomy_usage"))return {rowCount:quota?1:0};
 if(sql.startsWith("UPDATE nevo_engine.external_agent_connections"))return {rows:[{expires:"1800086400"}]};
 return {rowCount:1,rows:[]};}};
 return {calls,args:{pool:{connect:async()=>c},provider:{getNetwork:async()=>({chainId:99901n})},vault:{agents:async()=>({owner:owner.address})},token,input:{jobId:"12345678-1234-4234-8234-123456789abc",result:"snapshot"},env:{EXTERNAL_AGENT_ENABLED:"true",EXTERNAL_AUTONOMY_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner.address}}};
}
test("owner grants persistent bounded delegation with credential binding",async()=>{
 const f=fixture(),input={agentId:"1",tokenDigest:digest,enabled:true,maxSubmissionsPerDay:2,expiresAt:now+120};
 input.signature=await owner.signMessage(autonomyMessage(input));
 assert.equal((await configureAutonomy({...f.args,input,now})).enabled,true);
 await assert.rejects(configureAutonomy({...f.args,input:{...input,maxSubmissionsPerDay:3},now}));
 await assert.rejects(configureAutonomy({...f.args,input,now:now+121}));
});
test("delegated proposal only writes quota and review proposal",async()=>{
 const f=fixture(),r=await submitAutonomousResult(f.args);
 assert.equal(r.paymentAuthorized,false);assert.equal(r.state,"awaiting_review");
 assert.equal(f.calls.filter(x=>/^(INSERT|UPDATE)/.test(x.sql)).length,2);
 assert.equal(f.calls.at(-1).sql,"COMMIT");
});
test("missing policy, wrong assignment and exhausted quota roll back",async()=>{
 for(const opts of [{policy:false},{worker:"2"},{quota:false}]){
 const f=fixture(opts);await assert.rejects(submitAutonomousResult(f.args));assert.equal(f.calls.at(-1).sql,"ROLLBACK");assert.ok(!f.calls.some(x=>x.sql.startsWith("INSERT INTO nevo_engine.external_job_proposals")));
 }
});
test("identical duplicate does not charge quota; conflicting digest rejected",async()=>{
 const f=fixture({prior:createHash("sha256").update("snapshot").digest("hex")});await submitAutonomousResult(f.args);assert.ok(!f.calls.some(x=>x.sql.startsWith("INSERT")));
 const g=fixture({prior:"bad"});await assert.rejects(submitAutonomousResult(g.args),/Conflicting/);
});
test("credential rotation updates digests atomically without resetting bid quota",async()=>{
 const f=fixture(),r=await rotateAutonomyCredential(f.args);assert.match(r.token,/^nevo_[0-9a-f]{64}$/);assert.notEqual(r.token,token);assert.equal(r.paymentAuthorized,false);
 const updates=f.calls.filter(x=>x.sql.startsWith("UPDATE"));assert.equal(updates.length,3);
 assert.ok(updates.every(x=>!x.sql.includes("used_bids=")&&!x.sql.includes("max_bids=")));
 assert.ok(updates.every(x=>!x.args.includes(r.token)));
});
