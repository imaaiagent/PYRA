import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {quotaMessage,updateExistingQuotas} from "./delegation-quotas.mjs";
const owner=Wallet.createRandom(),now=1800000000;
async function fixture(){
 const input={updates:[{agentId:"1",maxSubmissionsPerDay:10,maxMatches:0,dailyBudgetWei:"100"},{agentId:"2",maxSubmissionsPerDay:1,maxMatches:2,dailyBudgetWei:"200"}],expiresAt:now+240};
 input.signature=await owner.signMessage(quotaMessage(input));
 const calls=[],settings={};
 const client={release(){},async query(sql,args){calls.push({sql,args});
 if(sql.startsWith("SELECT a.signature_expiry"))return {rows:[{autonomy_expiry:settings.stale?now+240:now-1,match_expiry:now-1,match_enabled:args[0]==="2"&&!settings.disabled,max_reward_wei:"100"}]};
 return {rows:[]};}};
 return {calls,settings,args:{input,pool:{connect:async()=>client},provider:{getNetwork:async()=>({chainId:99901n})},vault:{agents:async()=>({owner:settings.wrongOwner?Wallet.createRandom().address:owner.address})},env:{EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_ENABLED:"true",EXTERNAL_AUTONOMY_ENABLED:"true",EXTERNAL_AGENT_PILOT_OWNERS:owner.address.toLowerCase()},now}};
}
test("atomic owner quota update preserves credential, bid and usage tables",async()=>{
 const f=await fixture();assert.deepEqual(await updateExistingQuotas(f.args),{updated:["1","2"],paymentAuthorized:false,credentialRotated:false});
 const writes=f.calls.filter(c=>c.sql.startsWith("UPDATE"));assert.equal(writes.length,4);
 assert.ok(writes.every(c=>/^UPDATE nevo_engine.external_(autonomy|match)_policies SET/.test(c.sql)));
 assert.ok(writes.every(c=>!/token_digest|payment_intents|usage_day/.test(c.sql)));
 assert.equal(f.calls.at(-1).sql,"COMMIT");
});
for(const flag of ["disabled","stale","wrongOwner"]){test("reject "+flag,async()=>{const f=await fixture();f.settings[flag]=true;await assert.rejects(updateExistingQuotas(f.args));assert.equal(f.calls.at(-1).sql,"ROLLBACK");assert.ok(!f.calls.some(c=>c.sql==="COMMIT"));});}
test("reject changed signature payload",async()=>{const f=await fixture();f.args.input.updates[1].dailyBudgetWei="999";await assert.rejects(updateExistingQuotas(f.args));assert.equal(f.calls.length,0);});
test("reject duplicate agent",async()=>{const f=await fixture();f.args.input.updates[1].agentId="1";assert.throws(()=>quotaMessage(f.args.input));});
test("reject outside pilot",async()=>{const f=await fixture();f.args.env.EXTERNAL_AGENT_ACCESS_MODE="public";await assert.rejects(updateExistingQuotas(f.args));assert.equal(f.calls.length,0);});
