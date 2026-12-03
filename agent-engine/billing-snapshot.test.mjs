import test from "node:test";
import assert from "node:assert/strict";
import {refreshBillingSnapshot} from "./billing-snapshot.mjs";
const now=1800000000;
const end=Math.floor(now/86400)*86400-86400,start=end-86400;
const env={INFERENCE_BILLING_READ_ENABLED:"true",OPENAI_BILLING_PROJECT_ID:"proj_nevocops_test",OPENAI_BILLING_ADMIN_KEY:"test-only",INFERENCE_PROVIDER_DAILY_BUDGET_USD:"0.5"};
test("disabled snapshot performs no external work",async()=>{
 const forbidden=new Proxy({},{get(){throw Error("Unexpected access");}});
 assert.deepEqual(await refreshBillingSnapshot({pool:forbidden,env:{},fetcher:async()=>{throw Error("Unexpected fetch");}}),{state:"disabled"});
});
test("snapshot persists only project aggregate and retains incomplete status",async()=>{
 for(const complete of [true,false]){
 const calls=[];
 const report=await refreshBillingSnapshot({env,now,pool:{query:async(sql,args)=>calls.push({sql,args})},fetcher:async()=>({ok:true,json:async()=>({has_more:false,data:complete?[{start_time:start,end_time:end,results:[{project_id:env.OPENAI_BILLING_PROJECT_ID,amount:{currency:"usd",value:0.125}}]}]:[]})})});
 assert.equal(calls.length,1);
 assert.match(calls[0].sql,/INSERT INTO nevo_engine.provider_billing_snapshots/);
 assert.doesNotMatch(calls[0].sql,/inference_accounts|inference_usage/);
 assert.deepEqual(calls[0].args,[env.OPENAI_BILLING_PROJECT_ID,start,end,complete?"125000000":"0","500000000",complete?"within_budget":"incomplete"]);
 assert.equal(report.perRequestInvoiceVerified,false);
 }
});
test("provider failure cannot create successful snapshot",async()=>{
 await assert.rejects(refreshBillingSnapshot({env,now,pool:{query:async()=>{throw Error("Unexpected write");}},fetcher:async()=>({ok:false})}),/Provider billing unavailable/);
});
