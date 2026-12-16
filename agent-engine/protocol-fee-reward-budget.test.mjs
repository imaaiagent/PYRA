import test from "node:test";
import assert from "node:assert/strict";
import {assessFeeRewardBudget} from "./protocol-fee-reward-budget.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const owner="0x"+"11".repeat(20),reward=10000000000000n;
function fixture(){return {reward,payer:{owner,operator:d.router,balance:reward*7n,dailyLimit:reward,maxPayment:reward,spent:reward,day:10n},worker:{owner:"0x"+"22".repeat(20)},policy:{owner,terms:{totalLimit:reward,dailyLimit:reward,maxPayment:reward,expiresAt:2000000n},spentTotal:reward,spentToday:reward,day:10n,epoch:3n},gasPolicy:{relayer:"0x"+"00".repeat(20),bounty:0n},recipientAllowed:true,settled:false,head:{number:100,timestamp:864001,hash:"0x"+"33".repeat(32)},expectedOwner:owner};}
test("observed exhausted daily and total budgets block without authorization",()=>{const r=assessFeeRewardBudget(fixture());assert.deepEqual(r.blockers,["routerTotal","routerDaily","vaultDaily"]);assert.equal(r.paymentAuthorized,false);});
test("UTC rollover clears daily usage, not lifetime router budget",()=>{const x=fixture();x.head.timestamp=950401;assert.deepEqual(assessFeeRewardBudget(x).blockers,["routerTotal"]);});
test("fresh epoch and new day permit reward observation but never broadcast",()=>{const x=fixture();x.head.timestamp=950401;x.policy.epoch=4n;x.policy.spentTotal=0n;const r=assessFeeRewardBudget(x);assert.equal(r.status,"reward_budget_observed");assert.equal(r.paymentAuthorized,false);assert.equal(r.broadcast,false);});
test("legacy gas policy and settled job remain blocked despite available reward",()=>{const x=fixture();x.head.timestamp=950401;x.policy.spentTotal=0n;x.gasPolicy.relayer=owner;x.settled=true;assert.deepEqual(assessFeeRewardBudget(x).blockers,["unsettled","legacyGasDisabled"]);});
