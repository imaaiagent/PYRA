import test from "node:test";
import assert from "node:assert/strict";
import {checkBillingHealth} from "./billing-health.mjs";
const now=1800000000;
const env={INFERENCE_BILLING_HEALTH_ENABLED:"true",OPENAI_BILLING_PROJECT_ID:"proj_test",INFERENCE_PROVIDER_DAILY_BUDGET_USD:"1"};
const row={provider_nano_usd:"100000000",budget_nano_usd:"1000000000",state:"within_budget",observed_epoch:String(now)};
const check=(patch={},rows=[row])=>checkBillingHealth({now,env:{...env,...patch},pool:{query:async()=>({rows})}});
test("healthy closed billing snapshot permits health gate only",async()=>{
 assert.deepEqual(await check(),{allowed:true,reason:"billing_snapshot_healthy",realTimeCapVerified:false});
});
test("disabled, invalid and zero budget fail closed",async()=>{
 for(const [patch,reason] of [[{INFERENCE_BILLING_HEALTH_ENABLED:"false"},"billing_health_disabled"],[{OPENAI_BILLING_PROJECT_ID:"invalid"},"invalid_configuration"],[{INFERENCE_PROVIDER_DAILY_BUDGET_USD:"0"},"zero_budget"]])assert.deepEqual(await check(patch),{allowed:false,reason});
});
test("missing, stale, future, changed or exhausted snapshots deny inference",async()=>{
 assert.equal((await check({},[])).reason,"missing_snapshot");
 for(const [patch,reason] of [[{observed_epoch:String(now-7201)},"stale_snapshot"],[{observed_epoch:String(now+1)},"stale_snapshot"],[{budget_nano_usd:"2"},"budget_changed"],[{state:"incomplete"},"billing_review_required"],[{state:"budget_exceeded"},"billing_review_required"],[{provider_nano_usd:"1000000000"},"budget_exhausted"]])assert.deepEqual(await check({},[{...row,...patch}]),{allowed:false,reason});
});
test("query uses correct project and closed UTC day; database errors deny",async()=>{
 const end=Math.floor(now/86400)*86400-86400;
 const result=await checkBillingHealth({now,env,pool:{query:async(sql,args)=>{assert.deepEqual(args,["proj_test",end-86400,end]);throw Error("DB down");}}});
 assert.equal(result.reason,"billing_unavailable");
});
