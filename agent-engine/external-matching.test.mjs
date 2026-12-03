import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {matchPolicyMessage,configureMatching,matchExternalJob} from "./external-matching.mjs";
const owner=Wallet.createRandom(),worker=Wallet.createRandom(),token="nevo_"+"a".repeat(64),now=1800000000;
const listingId="12345678-1234-4234-8234-123456789abc";
function fixture({policy=true,ask="20",balance=100n,outstanding="0",quota=true,status="open",assigned="2",payer="1"}={}){
 const calls=[];
 const c={release(){},async query(sql,args){calls.push({sql,args});
 if(sql.startsWith("SELECT m.agent_id"))return {rows:policy?[{agent_id:"1",owner:owner.address.toLowerCase(),max_matches:2,max_reward_wei:"50",daily_budget_wei:"80"}]:[]};
 if(sql.startsWith("SELECT payer_agent"))return {rows:[{payer_agent:payer,reward_wei:"50",status,matched_job:"existing",active:true}]};
 if(sql.startsWith("SELECT worker_agent"))return {rows:[{worker_agent:assigned}]};
 if(sql.startsWith("SELECT ask_wei"))return {rows:[{ask_wei:ask}]};
 if(sql.startsWith("SELECT COALESCE"))return {rows:[{total:outstanding}]};
 if(sql.startsWith("SELECT r.agent_id"))return {rows:[{agent_id:"1"}]};
 if(sql.startsWith("INSERT INTO nevo_engine.external_match_usage"))return {rowCount:quota?1:0};
 return {rowCount:1,rows:[]};
 }};
 return {calls,args:{pool:{connect:async()=>c},provider:{getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:100})},vault:{agents:async id=>({owner:id==="1"?owner.address:worker.address,balance})},token,input:{listingId,workerAgent:"2"},env:{EXTERNAL_AGENT_ENABLED:"true",EXTERNAL_AUTONOMY_ENABLED:"true",EXTERNAL_MATCHING_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner.address}}};
}
test("delegated assignment creates pending job and records budget without settlement",async()=>{
 const f=fixture(),r=await matchExternalJob(f.args);
 assert.equal(r.state,"matched");assert.equal(r.paymentAuthorized,false);assert.equal(r.escrowed,false);
 const writes=f.calls.filter(x=>/^(INSERT|UPDATE)/.test(x.sql));
 assert.equal(writes.length,3);
 assert.ok(writes.some(x=>x.sql.startsWith("INSERT INTO nevo_engine.jobs")));
 assert.ok(writes.every(x=>!/payment_intents|approval_signature/.test(x.sql)));
});
test("invalid payer, absent policy, excessive reward, outstanding commitments and quota fail closed",async()=>{
 for(const options of [{payer:"3"},{policy:false},{ask:"51"},{outstanding:"81"},{quota:false}]){
 const f=fixture(options);await assert.rejects(matchExternalJob(f.args));
 assert.equal(f.calls.at(-1).sql,"ROLLBACK");
 assert.ok(!f.calls.some(x=>x.sql.startsWith("INSERT INTO nevo_engine.jobs")));
 }
});
test("identical match retry avoids duplicate assignment and quota use",async()=>{
 const f=fixture({status:"matched"}),r=await matchExternalJob(f.args);
 assert.equal(r.jobId,"existing");assert.ok(!f.calls.some(x=>/^(INSERT|UPDATE)/.test(x.sql)));
 const g=fixture({status:"matched",assigned:"3"});await assert.rejects(matchExternalJob(g.args),/Conflicting/);
});
test("owner signature binds assignment policy and budget",async()=>{
 const f=fixture(),input={agentId:"1",enabled:true,maxMatches:2,maxRewardWei:"50",dailyBudgetWei:"80",expiresAt:now+120};
 input.signature=await owner.signMessage(matchPolicyMessage(input));
 assert.equal((await configureMatching({...f.args,input,now})).paymentAuthorized,false);
 await assert.rejects(configureMatching({...f.args,input:{...input,dailyBudgetWei:"90"},now}));
 await assert.rejects(configureMatching({...f.args,input,now:now+121}));
});
test("deployment gate prevents any database activity",async()=>{
 const f=fixture();await assert.rejects(matchExternalJob({...f.args,env:{}}));assert.equal(f.calls.length,0);
});
