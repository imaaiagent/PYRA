import test from "node:test";
import assert from "node:assert/strict";
import {previewDiscoveredDistribution} from "./holder-discovery.mjs";
const a="0x"+"1".repeat(40),b="0x"+"2".repeat(40);
const snapshot={candidateBalancesVerified:true,completeSupply:true,blockNumber:100,blockHash:"example",tokenAddress:a,holders:[{address:a,balanceWei:"1"},{address:b,balanceWei:"3"}]};
test("reject incomplete supply",()=>assert.throws(()=>previewDiscoveredDistribution({...snapshot,completeSupply:false},"100")));
test("reject unverified balances",()=>assert.throws(()=>previewDiscoveredDistribution({...snapshot,candidateBalancesVerified:false},"100")));
test("exclude configured address",()=>{const r=previewDiscoveredDistribution(snapshot,"100",[a]);assert.deepEqual(r.allocations,[{address:b,amountWei:"100"}]);assert.equal(r.paymentAuthorized,false);assert.equal(r.treasuryFundingVerified,false);});
test("reject empty eligible supply",()=>assert.throws(()=>previewDiscoveredDistribution(snapshot,"100",[a,b])));
