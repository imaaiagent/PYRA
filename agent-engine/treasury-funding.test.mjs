import test from "node:test";import assert from "node:assert/strict";import {checkTreasuryFunding} from "./treasury-funding.mjs";
const treasury="0x"+"1".repeat(40);
const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:100,hash:"block"}),getBalance:async()=>100n};
test("sufficient balance is not authorization",async()=>{const r=await checkTreasuryFunding({provider,treasury,budgetWei:"100"});assert.equal(r.balanceCoversBudget,true);assert.equal(r.paymentAuthorized,false);assert.equal(r.revenueVerified,false);});
test("insufficient balance",async()=>assert.equal((await checkTreasuryFunding({provider,treasury,budgetWei:"101"})).balanceCoversBudget,false));
test("wrong chain rejected",async()=>assert.rejects(checkTreasuryFunding({provider:{...provider,getNetwork:async()=>({chainId:1n})},treasury,budgetWei:"100"})));
