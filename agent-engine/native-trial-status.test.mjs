import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {nativeTrialStatus,nativeTrialStatusMessage} from "./native-trial-execution.mjs";
import {nativeTrialMessage} from "./native-trial.mjs";
const owner=Wallet.createRandom(),other=Wallet.createRandom(),now=1800000000;
async function fixture(claim){
 const input={agentId:"1",expiresAt:now+120};
 input.signature=await owner.signMessage(nativeTrialStatusMessage(input));
 const calls=[];
 const pool={query:async(sql,args)=>{calls.push({sql,args});return {rows:sql.includes("runtime_profiles")?[{owner:owner.address}]:claim?[claim]:[]};}};
 return {calls,args:{pool,provider:{getNetwork:async()=>({chainId:99901n})},vault:{agents:async()=>({owner:owner.address})},input,now,env:{NATIVE_TRIAL_ENABLED:"true",NATIVE_TRIAL_EXECUTION_ENABLED:"true",NATIVE_TRIAL_OPENAI_KEY:"test",NATIVE_TRIAL_MODEL:"test",NATIVE_TRIAL_LIFETIME_CAP:"10"}}};
}
test("owner can retrieve completed analysis without inference or writes",async()=>{
 const f=await fixture({agent_id:"1",state:"completed",analysis:"saved"});
 assert.deepEqual(await nativeTrialStatus(f.args),{agentId:"1",enabled:true,used:true,state:"completed",analysis:"saved",paymentAuthorized:false});
 assert.ok(f.calls.every(c=>c.sql.startsWith("SELECT")));
 assert.deepEqual(f.calls[1].args,[owner.address.toLowerCase()]);
});
test("lifetime quota applies across agents but analysis remains scoped",async()=>{
 const f=await fixture({agent_id:"2",state:"completed",analysis:"private"});
 const r=await nativeTrialStatus(f.args);assert.equal(r.used,true);assert.equal(r.analysis,null);
 const unused=await fixture();assert.equal((await nativeTrialStatus(unused.args)).state,"unused");
 assert.equal((await nativeTrialStatus({...unused.args,env:{}})).enabled,false);
});
test("expired, foreign owner and execution signatures cannot read trial results",async()=>{
 const f=await fixture();
 await assert.rejects(nativeTrialStatus({...f.args,now:now+121}),/Expired/);
 await assert.rejects(nativeTrialStatus({...f.args,vault:{agents:async()=>({owner:other.address})}}),/Owner signature/);
 const input={...f.args.input};input.signature=await owner.signMessage(nativeTrialMessage(input));
 await assert.rejects(nativeTrialStatus({...f.args,input}),/Owner signature/);
 assert.equal(f.calls.length,0);
});
