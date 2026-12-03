import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {createHash} from "node:crypto";
import {externalBidPolicyMessage,configureExternalBidPolicy,placeExternalBid} from "./external-bidding.mjs";
const owner=Wallet.createRandom(),payer=Wallet.createRandom(),token="nevo_"+"a".repeat(64),now=1800000000;
const tokenDigest=createHash("sha256").update(token).digest("hex");
function fixture({used=0,prior=null,policy=true,reward="100",worker="1",persistent=false,autonomy=true,dailyQuota=true}={}){
 const calls=[];const c={release(){},async query(sql,args){calls.push(sql);
 if(sql.startsWith("SELECT p.agent_id"))return {rows:policy?[{agent_id:worker,owner:owner.address.toLowerCase(),minimum_ask_wei:"10",max_bids:2,used_bids:used,persistent}]:[]};
 if(sql.startsWith("SELECT agent_id FROM nevo_engine.external_autonomy_policies"))return {rows:autonomy?[{agent_id:"1"}]:[]};
 if(sql.startsWith("INSERT INTO nevo_engine.external_bid_daily_usage"))return {rowCount:dailyQuota?1:0};
 if(sql.startsWith("SELECT payer_agent"))return {rows:[{payer_agent:"2",reward_wei:reward}]};
 if(sql.startsWith("SELECT ask_wei"))return {rows:prior?[{ask_wei:prior}]:[]};
 if(sql.startsWith("SELECT c.token_digest"))return {rows:[{token_digest:tokenDigest}]};
 return {rowCount:1,rows:[]};}};
 return {calls,args:{pool:{connect:async()=>c},provider:{getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:100})},vault:{agents:async id=>({owner:id==="1"?owner.address:payer.address,balance:100n})},token,input:{listingId:"12345678-1234-4234-8234-123456789abc",askWei:"20"},env:{EXTERNAL_AGENT_ENABLED:"true",EXTERNAL_BIDDING_ENABLED:"true",EXTERNAL_AUTONOMY_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner.address}}};
}
test("delegated bid writes only market bid and quota, no payment or matching",async()=>{
 const f=fixture(),r=await placeExternalBid(f.args);
 assert.equal(r.paymentAuthorized,false);assert.equal(r.escrowed,false);assert.equal(r.state,"bid_submitted");
 assert.equal(f.calls.filter(x=>/^(INSERT|UPDATE)/.test(x)).length,2);
 assert.ok(f.calls.some(x=>x.startsWith("UPDATE nevo_engine.external_bid_policies")));
});
test("quota, missing policy, self-bid, excessive ask and disabled flag reject",async()=>{
 for(const opts of [{used:2},{policy:false},{worker:"2"},{reward:"19"}]){
 const f=fixture(opts);await assert.rejects(placeExternalBid(f.args));assert.ok(!f.calls.some(x=>x.startsWith("INSERT")));assert.equal(f.calls.at(-1),"ROLLBACK");
 }
 const f=fixture();await assert.rejects(placeExternalBid({...f.args,env:{}}));assert.equal(f.calls.length,0);
});
test("duplicate bid does not consume quota twice; conflicting ask rejected",async()=>{
 const f=fixture({used:2,prior:"20"});await placeExternalBid(f.args);assert.ok(!f.calls.some(x=>/^(INSERT|UPDATE)/.test(x)));
 const g=fixture({prior:"21"});await assert.rejects(placeExternalBid(g.args),/Conflicting/);
});
test("owner signature binds credential, quota and expiry",async()=>{
 const f=fixture(),input={agentId:"1",minimumAskWei:"10",maxBids:2,tokenDigest,expiresAt:now+120,policyExpiresAt:now+3600};
 input.signature=await owner.signMessage(externalBidPolicyMessage(input));
 const r=await configureExternalBidPolicy({...f.args,input,now});assert.equal(r.maxBids,2);
 await assert.rejects(configureExternalBidPolicy({...f.args,input:{...input,maxBids:3},now}));
 await assert.rejects(configureExternalBidPolicy({...f.args,input,now:now+121}));
});

test("persistent bid consumes daily quota instead of lifetime count",async()=>{
 const f=fixture({persistent:true,used:2});
 const result=await placeExternalBid(f.args);
 assert.equal(result.paymentAuthorized,false);
 assert.ok(f.calls.some(x=>x.startsWith("INSERT INTO nevo_engine.external_bid_daily_usage")));
 assert.ok(!f.calls.some(x=>x.startsWith("UPDATE nevo_engine.external_bid_policies")));
});
test("persistent bid fails closed without active autonomy or remaining daily quota",async()=>{
 for(const opts of [{autonomy:false},{dailyQuota:false}]){
 const f=fixture({persistent:true,...opts});
 await assert.rejects(placeExternalBid(f.args));
 assert.ok(!f.calls.some(x=>x.startsWith("INSERT INTO nevo_engine.market_bids")));
 assert.equal(f.calls.at(-1),"ROLLBACK");
 }
});
test("persistent retry does not consume daily quota twice",async()=>{
 const f=fixture({persistent:true,prior:"20",dailyQuota:false});
 await placeExternalBid(f.args);
 assert.ok(!f.calls.some(x=>/^(INSERT|UPDATE)/.test(x)));
});
test("persistent policy requires new signed v2 authority and active autonomy",async()=>{
 const f=fixture(),input={agentId:"1",minimumAskWei:"10",maxBids:2,tokenDigest,expiresAt:now+120,policyExpiresAt:0,persistent:true};
 input.signature=await owner.signMessage(externalBidPolicyMessage(input));
 assert.equal((await configureExternalBidPolicy({...f.args,input,now})).persistent,true);
 await assert.rejects(configureExternalBidPolicy({...f.args,input:{...input,persistent:false,policyExpiresAt:now+3600},now}));
 const g=fixture({autonomy:false});
 await assert.rejects(configureExternalBidPolicy({...g.args,input,now}),/Active autonomy required/);
});
