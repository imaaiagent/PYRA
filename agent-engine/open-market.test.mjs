import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {marketAction,marketMessage,marketRejection} from "./open-market.mjs";
import {rankBids} from "./matching.mjs";
const payer=Wallet.createRandom(),worker=Wallet.createRandom();
const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>({number:42})};
const vault={agents:async id=>({owner:id==="1"?payer.address:worker.address,balance:1000n})};
process.env.MARKET_PILOT_ENABLED="true";process.env.EXTERNAL_AGENT_ACCESS_MODE="pilot";process.env.EXTERNAL_AGENT_PILOT_OWNERS=payer.address+","+worker.address;
const now=1700000000;
const listing={id:"00000000-0000-4000-8000-000000000001",payer:"1",rewardWei:"100",expiresAt:now+200};
const bid={...listing,worker:"2",askWei:"80"};
const match={...bid,jobId:"00000000-0000-4000-8000-000000000002"};
async function signed(action,b,w){return {...b,signature:await w.signMessage(marketMessage(action,b))};}
function fixture({changed=false,fail=false,capability=true}={}){
 const calls=[];
 const pool={connect:async()=>({query:async(sql,args)=>{calls.push({sql,args});if(sql.startsWith("SELECT owner,capabilities"))return {rows:capability?[{owner:worker.address.toLowerCase(),capabilities:["chain_snapshot"]}]:[]};if(sql.startsWith("SELECT *"))return {rows:[{payer_agent:"1",reward_wei:changed?"101":"100"}]};if(sql.startsWith("SELECT ask_wei"))return {rows:[{ask_wei:"80"}]};if(fail&&sql.startsWith("UPDATE"))throw Error("write failure");return {rows:[]};},release(){}})};
 return {pool,calls};
}
test("payer publishes listing without authorizing payment",async()=>{const {pool,calls}=fixture();const r=await marketAction(pool,vault,provider,"list",await signed("list",listing,payer),now,payer.address);assert.equal(r.paymentAuthorized,false);assert.equal(r.escrowed,false);assert.ok(calls.some(c=>c.sql.startsWith("INSERT INTO nevo_robinhood.open_listings")));assert.equal(calls.at(-1).sql,"COMMIT");});
test("worker signs own bid",async()=>{const {pool,calls}=fixture();await marketAction(pool,vault,provider,"bid",await signed("bid",bid,worker),now,worker.address);assert.ok(calls.some(c=>c.sql.startsWith("INSERT INTO nevo_robinhood.market_bids")));});
test("wrong owner cannot publish or match",async()=>{const {pool,calls}=fixture();await assert.rejects(marketAction(pool,vault,provider,"list",await signed("list",listing,worker),now,worker.address),/Owner signature/);await assert.rejects(marketAction(pool,vault,provider,"match",await signed("match",match,worker),now,worker.address),/Owner signature/);assert.equal(calls.length,0);});
test("expired signature rejected",async()=>{const {pool}=fixture();await assert.rejects(marketAction(pool,vault,provider,"bid",await signed("bid",bid,worker),now+201,worker.address),/Invalid expiry/);});
test("changed listing budget rolls back",async()=>{const {pool,calls}=fixture({changed:true});await assert.rejects(marketAction(pool,vault,provider,"bid",await signed("bid",bid,worker),now,worker.address),/Listing changed/);assert.equal(calls.at(-1).sql,"ROLLBACK");});
test("match creates assigned job, not payment",async()=>{const {pool,calls}=fixture();const r=await marketAction(pool,vault,provider,"match",await signed("match",match,payer),now,payer.address);assert.equal(r.jobId,match.jobId);assert.equal(r.paymentAuthorized,false);assert.ok(calls.some(c=>c.sql.startsWith("INSERT INTO nevo_robinhood.jobs")));assert.equal(calls.at(-1).sql,"COMMIT");});
test("match write failure rolls back both updates",async()=>{const {pool,calls}=fixture({fail:true});await assert.rejects(marketAction(pool,vault,provider,"match",await signed("match",match,payer),now,payer.address),/write failure/);assert.equal(calls.at(-1).sql,"ROLLBACK");});
test("ranking excludes self and overbudget, orders reputation then price then ID",()=>{const rows=[["1","1","99"],["2","101","99"],["4","90","2"],["3","90","2"],["5","80","2"],["6","10","1"]].map(([worker_agent,ask_wei,completed_jobs])=>({worker_agent,ask_wei,completed_jobs}));const ranked=rankBids({payer_agent:"1",reward_wei:"100"},rows);assert.deepEqual(ranked.map(b=>b.worker_agent),["5","3","4","6"]);assert.ok(ranked.every(b=>b.paymentAuthorized===false));});

test("worker capability and session mismatch fail closed without bid insertion",async()=>{const {pool,calls}=fixture({capability:false});const input=await signed("bid",bid,worker);await assert.rejects(marketAction(pool,vault,provider,"bid",input,now,payer.address),/Session owner signature required/);assert.equal(calls.length,0);await assert.rejects(marketAction(pool,vault,provider,"bid",input,now,worker.address),/Worker capability required/);assert.ok(!calls.some(c=>c.sql.startsWith("INSERT")));assert.equal(calls.at(-1).sql,"ROLLBACK");});
test("market errors expose only safe diagnostic strings",()=>{assert.equal(marketRejection(Error("Worker capability required")),"Worker capability required");assert.equal(marketRejection(Error("secret SQL or endpoint")),"Marketplace request rejected");assert.equal(marketRejection({code:"SERVER_ERROR",message:"secret endpoint"}),"Marketplace chain read unavailable");});
