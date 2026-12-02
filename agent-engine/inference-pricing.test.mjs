import test from "node:test";
import assert from "node:assert/strict";
import {inferenceQuote,reservationQuote} from "./inference-pricing.mjs";
const rates={inputRateWei:"1000000",outputRateWei:"3000000"};
test("configured tariff accounts for input and output independently",()=>{
 assert.deepEqual(inferenceQuote({...rates,inputTokens:20,outputTokens:10}),{costWei:"50",basis:"configured_token_tariff",providerInvoiceVerified:false});
});
test("integer rounding occurs once on combined cost",()=>{
 assert.equal(inferenceQuote({inputTokens:1,outputTokens:1,inputRateWei:"1",outputRateWei:"1"}).costWei,"1");
 assert.equal(inferenceQuote({...rates,inputTokens:0,outputTokens:0}).costWei,"0");
});
test("reservation bounds valid usage",()=>{
 const bound=reservationQuote({...rates,maxInputTokens:1000,maxOutputTokens:250});
 assert.equal(bound.costWei,"1750");
 for(const inputTokens of [0,1,999,1000])for(const outputTokens of [0,1,249,250])assert.ok(BigInt(inferenceQuote({...rates,inputTokens,outputTokens}).costWei)<=BigInt(bound.costWei));
});
test("reject invalid rates, token counts and empty reservation",()=>{
 for(const value of ["0","-1","1.5","01",(2n**256n).toString()])assert.throws(()=>inferenceQuote({...rates,inputRateWei:value,inputTokens:1,outputTokens:1}),/Invalid inference rate/);
 for(const value of [-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>inferenceQuote({...rates,inputTokens:value,outputTokens:1}),/Invalid token count/);
 assert.throws(()=>reservationQuote({...rates,maxInputTokens:0,maxOutputTokens:250}),/Invalid token budget/);
});
test("reject quote exceeding uint256",()=>{
 assert.throws(()=>inferenceQuote({inputRateWei:(2n**256n-1n).toString(),outputRateWei:"1",inputTokens:2000000,outputTokens:0}),/overflow/);
});
