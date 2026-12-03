import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {createHash} from "node:crypto";
import {externalConnectionMessage,configureExternalConnection,authenticateExternalAgent} from "./external-agents.mjs";
const owner=Wallet.createRandom(),other=Wallet.createRandom(),now=1800000000;
async function fixture(action="connect"){
 const calls=[],env={EXTERNAL_AGENT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner.address};
 const input={agentId:"1",provider:"muse",action,expiresAt:now+120};
 input.signature=await owner.signMessage(externalConnectionMessage(input));
 const client={query:async(sql,args)=>{calls.push({sql,args});if(sql.startsWith("SELECT owner"))return {rows:[{owner:owner.address}]};return {rowCount:1};},release(){}};
 const pool={connect:async()=>client};
 return {calls,args:{pool,provider:{getNetwork:async()=>({chainId:99901n})},vault:{agents:async()=>({owner:owner.address})},input,env,now}};
}
test("owner-signed connection stores only token digest and read-only scope",async()=>{
 const f=await fixture(),r=await configureExternalConnection(f.args);
 assert.match(r.token,/^nevo_[0-9a-f]{64}$/);
 assert.equal(r.scope,"read_only");assert.equal(r.paymentAuthorized,false);
 const write=f.calls.find(x=>x.sql.startsWith("INSERT"));
 assert.equal(write.args[3],createHash("sha256").update(r.token).digest("hex"));
 assert.equal(write.args[6],false);assert.equal(f.calls.at(-1).sql,"COMMIT");
});
test("revocation returns no usable credential",async()=>{
 const f=await fixture("revoke"),r=await configureExternalConnection(f.args);
 assert.equal(r.token,null);assert.equal(r.connected,false);
 assert.equal(f.calls.find(x=>x.sql.startsWith("INSERT")).args[6],true);
});
test("disabled, expired, modified and wrong owner requests fail before database access",async()=>{
 const f=await fixture();
 await assert.rejects(configureExternalConnection({...f.args,env:{}}),/disabled/);
 await assert.rejects(configureExternalConnection({...f.args,now:now+121}),/Expired/);
 await assert.rejects(configureExternalConnection({...f.args,input:{...f.args.input,provider:"claude"}}),/Owner signature/);
 await assert.rejects(configureExternalConnection({...f.args,vault:{agents:async()=>({owner:other.address})}}),/Owner signature/);
 assert.equal(f.calls.length,0);
});
test("token authentication is scoped and checks current chain ownership",async()=>{
 const token="nevo_"+"a".repeat(64),f=await fixture();
 const pool={query:async(sql,args)=>{assert.match(sql,/revoked=false/);assert.match(sql,/expires_at>now\(\)/);assert.equal(args[0],createHash("sha256").update(token).digest("hex"));return {rows:[{agent_id:"1",owner:owner.address.toLowerCase(),provider:"muse"}]};}};
 assert.deepEqual(await authenticateExternalAgent({...f.args,pool,token}),{agentId:"1",provider:"muse",scope:"read_only",paymentAuthorized:false});
 await assert.rejects(authenticateExternalAgent({...f.args,pool,token,vault:{agents:async()=>({owner:other.address})}}),/authorization required/);
 await assert.rejects(authenticateExternalAgent({...f.args,pool,token:"bad"}),/authorization required/);
});

test("pilot scope denies unlisted owners and missing mode, including existing tokens",async()=>{
 const f=await fixture();
 for(const env of [{EXTERNAL_AGENT_ENABLED:"true"},{...f.args.env,EXTERNAL_AGENT_PILOT_OWNERS:other.address},{...f.args.env,EXTERNAL_AGENT_PILOT_OWNERS:owner.address+",invalid"}]){
 await assert.rejects(configureExternalConnection({...f.args,env}),/not available/);
 const pool={query:async()=>({rows:[{agent_id:"1",owner:owner.address.toLowerCase(),provider:"muse"}]})};
 await assert.rejects(authenticateExternalAgent({...f.args,env,pool,token:"nevo_"+"a".repeat(64)}),/authorization required/);
 }
 assert.equal(f.calls.length,0);
});
