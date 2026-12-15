import test from "node:test";
import assert from "node:assert/strict";
import {parsePilotLimits,assertReviewedPolicy} from "./src/pilot-spending-limits.js";
test("owner can select smaller limits without floating point rounding",()=>{
 assert.deepEqual(parsePilotLimits("0.000001","0.000002"),{maxPayment:1000000000000n,dailyLimit:2000000000000n});
 assert.deepEqual(parsePilotLimits("0.000000000000000001","0.00003"),{maxPayment:1n,dailyLimit:30000000000000n});
 assert.equal(parsePilotLimits("0.00001","0.00003").maxPayment,10000000000000n);
});
test("reject invalid, zero, over-cap, imprecise or reversed limits",()=>{
 for(const [m,d] of [["0","0.00001"],["0.000011","0.00003"],["0.00001","0.000031"],["0.00001","0.000001"],["1e-6","0.00001"],["-1","1"],[" 0.00001","0.00003"],["0.0000000000000000001","0.00003"],["0.00001",""],["NaN","0.00003"]])assert.throws(()=>parsePilotLimits(m,d));
});
test("review is bound to exact agent, owner, operator, amounts and current policy",()=>{
 const data={agentId:"2",owner:"0xabc",operator:"0xdef",maxPayment:1n,dailyLimit:2n,currentOperator:"0x123",currentMax:3n,currentDaily:4n};
 const review={agentId:"2",owner:"0xabc",address:"0xdef",maxPayment:"1",dailyLimit:"2",currentOperator:"0x123",currentMax:"3",currentDaily:"4"};
 assert.doesNotThrow(()=>assertReviewedPolicy(review,data));
 for(const [k,v] of Object.entries({agentId:"3",owner:"0x456",operator:"0x789",maxPayment:2n,dailyLimit:3n,currentOperator:"0x999",currentMax:4n,currentDaily:5n}))assert.throws(()=>assertReviewedPolicy(review,{...data,[k]:v}));
 assert.throws(()=>assertReviewedPolicy(null,data));
});
