import test from "node:test";
import assert from "node:assert/strict";
import {planExactFeeEnvelope,observeExactFeeQuote} from "./protocol-fee-exact-quote.mjs";
const base={gasEstimate:200000n,parentGas:30000n,baseFee:20000000n,feeData:{maxFeePerGas:40000000n,maxPriorityFeePerGas:1000000n},maxGasWei:10000000000000n,balanceWei:10020000000000n,feeWei:20000000000n};
test("exact quote includes parent gas, 20 percent headroom, separate protocol fee and hard cap",()=>{
 const p=planExactFeeEnvelope(base);
 assert.equal(p.gasLimit,240000n);
 assert.equal(p.maximumNetworkFeeWei,9600000000000n);
 assert.equal(p.maximumWalletDebitWei,9620000000000n);
 assert.equal(p.covered,true);
 const adjusted=planExactFeeEnvelope({...base,maxGasWei:8000000000000n});
 assert.equal(adjusted.gasLimit,p.gasLimit);
 assert.ok(adjusted.maximumNetworkFeeWei<=8000000000000n);
 assert.equal(adjusted.covered,true);
 assert.equal(planExactFeeEnvelope({...base,maxGasWei:1000000000000n}).gasBudgetCovered,false);
 assert.equal(planExactFeeEnvelope({...base,balanceWei:0n}).walletBalanceCovered,false);
 for(const patch of [{parentGas:200001n},{gasEstimate:1n},{feeWei:0n},{balanceWei:-1n}])assert.throws(()=>planExactFeeEnvelope({...base,...patch}));
});
test("exact quote disabled by default and rejects live gates before provider access",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected RPC")};
 const provider={getNetwork:fail,send:fail,getBlock:fail};
 const env={VERION_PROTOCOL_FEE_EXACT_QUOTE_ENABLED:"true",SETTLEMENT_PAUSED:"true"};
 for(const e of [{},{...env,SETTLEMENT_PAUSED:"false"},{...env,VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"},{...env,VERION_PROTOCOL_FEE_RESERVATION_ENABLED:"true"},{...env,STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true"}]){
  const r=await observeExactFeeQuote({provider,env:e});
  assert.equal(r.status,"disabled");assert.equal(r.broadcast,false);assert.equal(r.paymentAuthorized,false);
 }
 const r=await observeExactFeeQuote({provider,env});
 assert.equal(r.status,"exact_fee_quote_blocked");assert.equal(r.stage,"authorization");assert.equal(calls,0);
});
