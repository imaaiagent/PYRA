import {test} from "node:test";
import assert from "node:assert/strict";
import {evaluateOpportunity} from "./decision.mjs";
const base={taskType:"chain_snapshot",rewardWei:"100",costWei:"20",minProfitWei:"10",payerBalanceWei:"200",remainingLimitWei:"100"};
test("profitable opportunity recommended without payment authority",()=>{const r=evaluateOpportunity(base);assert.equal(r.decision,"recommend");assert.equal(r.estimatedProfitWei,"80");assert.equal(r.paymentAuthorized,false);});
for(const [reason,override] of Object.entries({unsupported_task:{taskType:"unknown"},zero_reward:{rewardWei:"0"},insufficient_profit:{costWei:"101"},insufficient_payer_balance:{payerBalanceWei:"99"},spending_limit:{remainingLimitWei:"99"}}))test("reject "+reason,()=>assert.ok(evaluateOpportunity({...base,...override}).reasons.includes(reason)));
test("reject invalid amounts",()=>assert.throws(()=>evaluateOpportunity({...base,rewardWei:"-1"})));
