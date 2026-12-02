import test from "node:test";
import assert from "node:assert/strict";
import {analyzeFundedCase} from "./brain.mjs";
function fixture(){
 const calls=[];
 const env={INFERENCE_BRAIN_ENABLED:"true",INFERENCE_FUNDING_ENABLED:"true",INFERENCE_PROVIDER_COST_READY:"true",OPENAI_API_KEY:"test-only",OPENAI_MODEL:"test-model",INFERENCE_INPUT_RATE_WEI:"1000000",INFERENCE_OUTPUT_RATE_WEI:"3000000"};
 const investigation={status:"reviewed",directive:"evaluate_profitable_listings",evidence:{blockNumber:42},findings:{profitableListings:1},memory:{priorCases:2}};
 const ledger={reserveInference:async(p,x)=>{calls.push(["reserve",x]);return {created:true};},resolveInference:async(p,x)=>{calls.push(["resolve",x]);}};
 const fetcher=async(url,opts)=>{calls.push(["fetch",JSON.parse(opts.body)]);return {ok:true,json:async()=>({usage:{prompt_tokens:20,completion_tokens:10},choices:[{message:{content:"Review evidence before action."}}]})};};
 return {calls,args:{pool:{},agentId:"1",slot:2,investigation,env,ledger,fetcher}};
}
test("brain is disabled by default without reservation or network access",async()=>{
 const f=fixture();f.args.env.INFERENCE_BRAIN_ENABLED="false";
 assert.equal((await analyzeFundedCase(f.args)).reason,"brain_disabled");assert.equal(f.calls.length,0);
});
test("brain reserves before calling model and settles configured tariff",async()=>{
 const f=fixture();const r=await analyzeFundedCase(f.args);
 assert.deepEqual(f.calls.map(x=>x[0]),["reserve","fetch","resolve"]);
 assert.equal(r.state,"settled");assert.equal(r.chargedWei,"50");assert.equal(r.maxCostWei,"8942");assert.equal(r.providerInvoiceVerified,false);assert.equal(r.paymentAuthorized,false);
 assert.equal(f.calls[2][1].actualCostWei,"50");assert.equal(f.calls[1][1].max_completion_tokens,250);
 assert.match(f.calls[1][1].messages[1].content,/priorCases/);
});
test("rejected reservation or duplicate case never calls provider",async()=>{
 const f=fixture();f.args.ledger.reserveInference=async()=>{throw Error("Insufficient");};
 assert.equal((await analyzeFundedCase(f.args)).reason,"reservation_rejected");assert.equal(f.calls.length,0);
 f.args.ledger.reserveInference=async()=>({created:false});
 assert.equal((await analyzeFundedCase(f.args)).reason,"case_already_reserved");assert.equal(f.calls.length,0);
});
test("provider failure leaves reservation uncertain rather than refunding",async()=>{
 const f=fixture();f.args.fetcher=async()=>{throw Error("timeout");};
 const r=await analyzeFundedCase(f.args);assert.equal(r.state,"uncertain");assert.equal(r.chargedWei,null);assert.equal(f.calls[1][1].state,"uncertain");
});
test("usage exceeding reserved bounds is not settled",async()=>{
 const f=fixture();f.args.fetcher=async()=>({ok:true,json:async()=>({usage:{prompt_tokens:8193,completion_tokens:10}})});
 assert.equal((await analyzeFundedCase(f.args)).state,"uncertain");assert.equal(f.calls[1][1].state,"uncertain");
});
test("blocked investigations and oversized context skip inference",async()=>{
 const f=fixture();f.args.investigation.status="blocked";assert.equal((await analyzeFundedCase(f.args)).reason,"case_not_eligible");
 f.args.investigation.status="reviewed";f.args.investigation.memory={text:"x".repeat(5000)};
 assert.equal((await analyzeFundedCase(f.args)).reason,"context_too_large");assert.equal(f.calls.length,0);
});
