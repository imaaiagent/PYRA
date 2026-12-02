import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {marketAction,marketMessage} from "./open-market.mjs";
import {rankBids} from "./matching.mjs";
const payer=Wallet.createRandom(),worker=Wallet.createRandom();
const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:42})};
const vault={agents:async id=>({owner:id==="1"?payer.address:worker.address,balance:1000n})};
const now=1700000000;
const listing={id:"00000000-0000-4000-8000-000000000001",payer:"1",rewardWei:"100",expiresAt:now+200};
const bid={...listing,worker:"2",askWei:"80"};
const match={...bid,jobId:"00000000-0000-4000-8000-000000000002"};
async function signed(action,b,w){return {...b,signature:await w.signMessage(marketMessage(action,b))};}
function fixture({changed=false,fail=false}={}){
 const calls=[];
 const pool={connect:async()=>({query:async(sql,args)=>{calls.push({sql,args});if(sql.startsWith("SELECT *"))return {rows:[{payer_agent:"1",reward_wei:changed?"101":"100"}]};if(sql.startsWith("SELECT ask_wei"))return {rows:[{ask_wei:"80"}]};if(fail&&sql.startsWith("UPDATE"))throw Error("write failure");return {rows:[]};},release(){}})};
 return {pool,calls};
}
test("payer publishes listing without authorizing payment",async()=>{const {pool,calls}=fixture();const r=await marketAction(pool,vault,provider,"list",await signed("list",listing,payer),now);assert.equal(r.paymentAuthorized,false);assert.equal(r.escrowed,false);assert.ok(calls.some(c=>c.sql.startsWith("INSERT INTO nevo_engine.open_listings")));assert.equal(calls.at(-1).sql,"COMMIT");});
test("worker signs own bid",async()=>{const {pool,calls}=fixture();await marketAction(pool,vault,provider,"bid",await signed("bid",bid,worker),now);assert.ok(calls.some(c=>c.sql.startsWith("INSERT INTO nevo_engine.market_bids")));});
test("wrong owner cannot publish or match",async()=>{const {pool,calls}=fixture();await assert.rejects(marketAction(pool,vault,provider,"list",await signed("list",listing,worker),now),/Owner signature/);await assert.rejects(marketAction(pool,vault,provider,"match",await signed("match",match,worker),now),/Owner signature/);assert.equal(calls.length,0);});
test("expired signature rejected",async()=>{const {pool}=fixture();await assert.rejects(marketAction(pool,vault,provider,"bid",await signed("bid",bid,worker),now+201),/Invalid expiry/);});
test("changed listing budget rolls back",async()=>{const {pool,calls}=fixture({changed:true});await assert.rejects(marketAction(pool,vault,provider,"bid",await signed("bid",bid,worker),now),/Listing changed/);assert.equal(calls.at(-1).sql,"ROLLBACK");});
test("match creates assigned job, not payment",async()=>{const {pool,calls}=fixture();const r=await marketAction(pool,vault,provider,"match",await signed("match",match,payer),now);assert.equal(r.jobId,match.jobId);assert.equal(r.paymentAuthorized,false);assert.ok(calls.some(c=>c.sql.startsWith("INSERT INTO nevo_engine.jobs")));assert.equal(calls.at(-1).sql,"COMMIT");});
test("match write failure rolls back both updates",async()=>{const {pool,calls}=fixture({fail:true});await assert.rejects(marketAction(pool,vault,provider,"match",await signed("match",match,payer),now),/write failure/);assert.equal(calls.at(-1).sql,"ROLLBACK");});
test("ranking excludes self and overbudget, orders reputation then price then ID",()=>{const rows=[["1","1","99"],["2","101","99"],["4","90","2"],["3","90","2"],["5","80","2"],["6","10","1"]].map(([worker_agent,ask_wei,completed_jobs])=>({worker_agent,ask_wei,completed_jobs}));const ranked=rankBids({payer_agent:"1",reward_wei:"100"},rows);assert.deepEqual(ranked.map(b=>b.worker_agent),["5","3","4","6"]);assert.ok(ranked.every(b=>b.paymentAuthorized===false));});
