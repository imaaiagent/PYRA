import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {nativeTrialMessage,reserveNativeTrial} from "./native-trial.mjs";
const owner=Wallet.createRandom(),other=Wallet.createRandom(),now=1800000000;
async function fixture({used="0",duplicate=false}={}){
 const input={agentId:"1",expiresAt:now+120};
 input.signature=await owner.signMessage(nativeTrialMessage(input));
 const calls=[];
 const client={query:async(sql,args)=>{
  calls.push({sql,args});
  if(sql.startsWith("SELECT owner"))return {rows:[{owner:owner.address}]};
  if(sql.startsWith("SELECT count"))return {rows:[{total:used}]};
  if(sql.startsWith("INSERT"))return {rowCount:duplicate?0:1};
  return {};
 },release(){}};
 return {calls,args:{pool:{connect:async()=>client},provider:{getNetwork:async()=>({chainId:99901n})},vault:{agents:async()=>({owner:owner.address})},input,now,env:{NATIVE_TRIAL_ENABLED:"true",NATIVE_TRIAL_LIFETIME_CAP:"100"}}};
}
test("native trial reservation uses a transaction and shared quota lock",async()=>{
 const f=await fixture(),r=await reserveNativeTrial(f.args);
 assert.equal(r.state,"reserved");assert.equal(r.paymentAuthorized,false);
 assert.match(r.requestId,/^[0-9a-f-]{36}$/);
 assert.equal(f.calls[0].sql,"BEGIN");assert.match(f.calls[1].sql,/pg_advisory_xact_lock/);
 const write=f.calls.find(c=>c.sql.startsWith("INSERT"));
 assert.match(write.sql,/ON CONFLICT\(owner\) DO NOTHING/);assert.equal(write.args[0],owner.address.toLowerCase());
 assert.equal(f.calls.at(-1).sql,"COMMIT");
});
test("duplicate wallet and exhausted platform quota roll back",async()=>{
 for(const [options,error] of [[{duplicate:true},/already used/],[{used:"100"},/quota exhausted/]]){
  const f=await fixture(options);await assert.rejects(reserveNativeTrial(f.args),error);
  assert.equal(f.calls.at(-1).sql,"ROLLBACK");
  if(options.used)assert.ok(!f.calls.some(c=>c.sql.startsWith("INSERT")));
 }
});
test("disabled trial, invalid cap, stale signature and wrong owner fail before database access",async()=>{
 const f=await fixture();
 for(const [patch,error] of [[{env:{}},/disabled/],[{env:{...f.args.env,NATIVE_TRIAL_LIFETIME_CAP:"0"}},/cap unavailable/],[{now:now+121},/Expired/],[{vault:{agents:async()=>({owner:other.address})}},/Owner signature/],[{provider:{getNetwork:async()=>({chainId:1n})}},/Wrong chain/]]){
  await assert.rejects(reserveNativeTrial({...f.args,...patch}),error);
 }
 assert.equal(f.calls.length,0);
});
