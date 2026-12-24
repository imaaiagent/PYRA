import test from "node:test";
import assert from "node:assert/strict";
import {readRuntimeObservation} from "./runtime-readonly-observation.mjs";
const owner="0x"+"11".repeat(20),operator="0x"+"22".repeat(20),other="0x"+"33".repeat(20),zero="0x"+"00".repeat(20);
const time=Date.parse("2026-12-24T08:00:00Z"),block={number:141061600,hash:"0x"+"ab".repeat(32),timestamp:time/1000-2};
const config={enabled:true,capitalReserveWei:"100",gasReserveWei:"500000",maxGasWei:"500000"};
const fixture=(overrides={})=>{
 const calls=[];
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async tag=>{calls.push(["block",tag]);return block;},getBalance:async(addr,tag)=>{calls.push(["balance",addr,tag]);return 200000n;},getFeeData:async()=>({maxFeePerGas:2n}),getCode:async(addr,tag)=>{calls.push(["code",addr,tag]);return "0x";},...overrides.provider};
 const vault={agents:async(id,opts)=>{calls.push(["agents",id,opts]);return {owner,operator,balance:50n};},...overrides.vault};
 const pool={query:async(sql,params)=>{assert.match(sql,/^SELECT config FROM nevo_robinhood.runtime_profiles WHERE agent_id=\$1 AND lower\(owner\)=\$2$/);assert.deepEqual(params,["2",owner]);calls.push(["select"]);return {rows:[{config}]};},...overrides.pool};
 return {calls,args:{pool,provider,vault,owner,agentId:"2",clock:()=>time}};
};
test("owner observation is block-pinned, reports real blockers and has no payment or persistence authority",async()=>{
 const {calls,args}=fixture();const v=await readRuntimeObservation(args);
 assert.equal(v.mode,"on_demand_readonly");assert.equal(v.chainId,4663);assert.equal(v.blockNumber,block.number);assert.equal(v.blockHash,block.hash);assert.equal(v.observedAt,new Date(time).toISOString());
 assert.equal(v.vaultBalanceWei,"50");assert.equal(v.operatorAccountType,"eoa");assert.equal(v.operatorBalanceWei,"200000");assert.equal(v.legacyFundingScope,"legacy_advisory_only");assert.equal(v.capitalReserveWei,"100");assert.equal(v.operatorGasBalanceWei,"200000");assert.equal(v.gasEstimateWei,"300000");assert.equal(v.checks,"blocked");assert.deepEqual(v.blockers,["capital_below_reserve","gas_wallet_below_reserve","gas_insufficient"]);
 for(const key of ["paymentAuthorized","executionAuthorized","broadcast","storageWritten","modelCalled"])assert.equal(v[key],false);
 assert.deepEqual(calls.filter(c=>c[0]==="agents"),[["agents","2",{blockTag:block.number}],["agents","2",undefined]]);
 assert.deepEqual(calls.filter(c=>c[0]==="balance"),[["balance",operator,block.number]]);
 assert.equal(calls.filter(c=>c[0]==="select").length,1);
});
test("owner and chain scope fail closed before profile access",async()=>{
 const denied=fixture({vault:{agents:async()=>({owner:other,operator,balance:50n})},pool:{query:async()=>{throw Error("must not read");}}});assert.equal(await readRuntimeObservation(denied.args),null);
 const wrong=fixture({provider:{getNetwork:async()=>({chainId:1n})},pool:{query:async()=>{throw Error("must not read");}}});await assert.rejects(readRuntimeObservation(wrong.args),/Invalid observation scope/);
 let n=0;const changed=fixture({vault:{agents:async()=>({owner:n++?other:owner,operator,balance:50n})}});assert.equal(await readRuntimeObservation(changed.args),null);
 const fork=fixture({provider:{getBlock:async tag=>tag==="latest"?block:{...block,hash:"0x"+"cd".repeat(32)}}});await assert.rejects(readRuntimeObservation(fork.args),/Observation block changed/);
});
test("missing gas/quote and an owner or zero operator are not fabricated balances",async()=>{
 const missing=fixture({provider:{getBalance:async()=>{throw Error("unavailable");},getFeeData:async()=>{throw Error("unavailable");}}});const v=await readRuntimeObservation(missing.args);assert.equal(v.operatorGasBalanceWei,null);assert.equal(v.gasEstimateWei,null);assert.ok(v.blockers.includes("operator_balance_unavailable"));assert.ok(v.blockers.includes("gas_quote_unavailable"));
 for(const op of [owner,zero]){const {args}=fixture({vault:{agents:async()=>({owner,operator:op,balance:50n})},provider:{getBalance:async()=>{throw Error("must not read owner balance");}}});const v=await readRuntimeObservation(args);assert.equal(v.operatorGasBalanceWei,null);assert.ok(v.blockers.includes("dedicated_operator_required"));}
});
test("missing, invalid or paused profile does not imply execution readiness",async()=>{
 for(const [rows,expected,checks] of [[[],"not_configured","unavailable"],[[{config:{enabled:true}}],"unavailable","unavailable"],[[{config:{...config,enabled:false}}],"paused","blocked"]]){
 const {args}=fixture({pool:{query:async()=>({rows})}});const v=await readRuntimeObservation(args);assert.equal(v.profileStatus,expected);assert.equal(v.checks,checks);assert.equal(v.executionAuthorized,false);}
 const {args}=fixture({vault:{agents:async()=>({owner,operator,balance:1000n})},provider:{getBalance:async()=>1000000n}});const v=await readRuntimeObservation(args);assert.equal(v.checks,"clear");assert.equal(v.paymentAuthorized,false);
});

test("contract and delegated operators are not gas signer wallets",async()=>{
 for(const [code,type] of [["0x6000","contract"],["0xef0100"+"33".repeat(20),"delegated"],[null,"unavailable"]]){
  const {args}=fixture({provider:{getCode:async()=>code}});
  const v=await readRuntimeObservation(args);
  assert.equal(v.operatorAccountType,type);assert.equal(v.operatorBalanceWei,"200000");assert.equal(v.operatorGasBalanceWei,null);
  assert.equal(v.blockers.includes("gas_insufficient"),false);assert.equal(v.blockers.includes("gas_wallet_below_reserve"),false);assert.notEqual(v.checks,"clear");
  assert.equal(v.paymentAuthorized,false);
 }
});
