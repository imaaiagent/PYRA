import test from "node:test";
import assert from "node:assert/strict";
import {fetchProviderBilling} from "./provider-billing-openai.mjs";
const start=1800000000-1800000000%86400,end=start+2*86400;
const env={INFERENCE_BILLING_READ_ENABLED:"true",OPENAI_BILLING_PROJECT_ID:"proj_nevocops_test",OPENAI_BILLING_ADMIN_KEY:"test-only"};
const bucket=(t,value)=>({start_time:t,end_time:t+86400,results:[{project_id:env.OPENAI_BILLING_PROJECT_ID,amount:{currency:"usd",value}}]});
const base={start,end,allocatedBudgetUsd:"0.5",env,now:end+86400};
const response=data=>({ok:true,json:async()=>data});
test("billing disabled and open windows reject before network access",async()=>{
 const fetcher=async()=>{throw Error("Unexpected network call");};
 await assert.rejects(fetchProviderBilling({...base,env:{},fetcher}),/Billing read disabled/);
 await assert.rejects(fetchProviderBilling({...base,now:end,fetcher}),/closed UTC/);
});
test("project costs pagination sums only selected project and does not verify invoices",async()=>{
 const requests=[];
 const result=await fetchProviderBilling({...base,fetcher:async(url,opts)=>{
 const u=new URL(url);requests.push(u);assert.equal(u.origin,"https://api.openai.com");assert.equal(u.pathname,"/v1/organization/costs");assert.equal(opts.method,"GET");assert.equal(opts.redirect,"error");assert.equal(u.searchParams.get("project_ids"),env.OPENAI_BILLING_PROJECT_ID);
 return requests.length===1?response({data:[bucket(start,0.125)],has_more:true,next_page:"cursor1"}):response({data:[bucket(start+86400,0.25)],has_more:false});
 }});
 assert.equal(requests[1].searchParams.get("page"),"cursor1");
 assert.equal(result.providerTotalNanoUsd,"375000000");assert.equal(result.state,"within_budget");assert.equal(result.invoiceFinal,false);assert.equal(result.perRequestInvoiceVerified,false);assert.equal(result.paymentAuthorized,false);
});
test("missing billing days remain incomplete",async()=>{
 const result=await fetchProviderBilling({...base,fetcher:async()=>response({data:[bucket(start,0.125)],has_more:false})});
 assert.equal(result.state,"incomplete");
});
test("reject foreign project, currency and repeated buckets",async()=>{
 const foreign=bucket(start,0.125);foreign.results[0].project_id="proj_other";
 const currency=bucket(start,0.125);currency.results[0].amount.currency="eur";
 for(const data of [[foreign],[currency],[bucket(start,0.125),bucket(start,0.125)]]){
 await assert.rejects(fetchProviderBilling({...base,fetcher:async()=>response({data,has_more:false})}),/Invalid/);
 }
});
test("reject provider failure and cyclic pagination",async()=>{
 await assert.rejects(fetchProviderBilling({...base,fetcher:async()=>({ok:false})}),/Provider billing unavailable/);
 await assert.rejects(fetchProviderBilling({...base,fetcher:async()=>response({data:[],has_more:true,next_page:"repeated"})}),/Invalid billing cursor/);
});
