import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {nativeTrialMessage} from "./native-trial.mjs";
import {executeNativeTrial} from "./native-trial-execution.mjs";
async function fixture(){
 const owner=Wallet.createRandom(),input={agentId:"1",expiresAt:Math.floor(Date.now()/1000)+120};
 input.signature=await owner.signMessage(nativeTrialMessage(input));
 const calls=[];let claimed=false;
 const client={query:async(sql,args)=>{
 calls.push(sql);
 if(sql.startsWith("SELECT owner"))return {rows:[{owner:owner.address}]};
 if(sql.startsWith("SELECT count"))return {rows:[{total:"0"}]};
 if(sql.startsWith("INSERT")){if(claimed)return {rowCount:0};claimed=true;return {rowCount:1};}
 return {};
 },release(){}};
 const pool={connect:async()=>client,query:async(sql,args)=>{
 calls.push(sql);
 if(sql.startsWith("SELECT"))return {rows:[{investigation:{status:"reviewed",findings:["example"]}}]};
 return {rowCount:1};
 }};
 const env={NATIVE_TRIAL_ENABLED:"true",NATIVE_TRIAL_EXECUTION_ENABLED:"true",NATIVE_TRIAL_OPENAI_KEY:"test-only",NATIVE_TRIAL_MODEL:"test-model",NATIVE_TRIAL_LIFETIME_CAP:"10"};
 return {calls,args:{pool,provider:{getNetwork:async()=>({chainId:99901n})},vault:{agents:async()=>({owner:owner.address})},input,env}};
}
test("native execution is bounded and a second claim cannot call provider",async()=>{
 const f=await fixture();let count=0;
 const fetcher=async(url,opts)=>{
 count++;assert.equal(url,"https://api.openai.com/v1/chat/completions");assert.equal(opts.redirect,"error");
 assert.equal(JSON.parse(opts.body).max_completion_tokens,250);
 assert.equal(opts.headers.Authorization,"Bearer test-only");
 return {ok:true,json:async()=>({choices:[{message:{content:"Analysis"}}]})};
 };
 const result=await executeNativeTrial({...f.args,fetcher});
 assert.equal(result.state,"completed");assert.equal(result.analysis,"Analysis");assert.equal(result.paymentAuthorized,false);
 await assert.rejects(executeNativeTrial({...f.args,fetcher}),/already used/);assert.equal(count,1);
});
test("provider failure consumes reservation without automatic retry",async()=>{
 const f=await fixture();let count=0;
 const result=await executeNativeTrial({...f.args,fetcher:async()=>{count++;throw Error("timeout");}});
 assert.equal(result.state,"uncertain");assert.equal(count,1);assert.ok(f.calls.some(s=>s.includes("SET state='uncertain'")));
});
test("disabled execution does not access database or provider",async()=>{
 const f=await fixture();
 await assert.rejects(executeNativeTrial({...f.args,env:{},fetcher:async()=>{throw Error("unexpected");}}),/unavailable/);
 assert.equal(f.calls.length,0);
});
