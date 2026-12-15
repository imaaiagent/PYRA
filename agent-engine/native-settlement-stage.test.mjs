import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,Transaction,Interface} from "ethers";
import {nativeExecutionEnabled,assertNativeSignedTransaction,stageNativePayment,assertNoUnresolvedLocalOperator} from "./native-settlement-stage.mjs";
const abi=new Interface(["function pay(uint256,uint256,uint256)"]);
async function fixture(){
 const signer=Wallet.createRandom(),vault=Wallet.createRandom().address;
 const approval={vault,operator:signer.address,payerAgent:"2",workerAgent:"1",rewardWei:"10000000000000"};
 const nonce=4,raw=await signer.signTransaction({chainId:4663,nonce,to:vault,value:0,data:abi.encodeFunctionData("pay",[2,1,approval.rewardWei]),gasLimit:50000,gasPrice:1,type:0});
 return {raw,hash:Transaction.from(raw).hash,nonce,approval,maxGasWei:100000n,balance:100000n};
}
test("disabled by default without touching signer or database",async()=>{assert.equal(nativeExecutionEnabled({}),false);await assert.rejects(stageNativePayment({env:{}}),/disabled/);});
test("all execution flags required",()=>{const env={ROBINHOOD_SETTLEMENT_RELEASE:"true",NATIVE_SETTLEMENT_EXECUTION_ENABLED:"true",SETTLEMENT_PAUSED:"false",EXTERNAL_AGENT_ACCESS_MODE:"pilot"};assert.equal(nativeExecutionEnabled(env),true);for(const key of Object.keys(env)){const copy={...env};delete copy[key];assert.equal(nativeExecutionEnabled(copy),false);}});
test("exact signed transaction accepted",async()=>{assertNativeSignedTransaction(await fixture());});
for(const [name,mutate] of [["reward",f=>f.approval.rewardWei="1"],["recipient",f=>f.approval.workerAgent="3"],["nonce",f=>f.nonce++],["vault",f=>f.approval.vault=Wallet.createRandom().address],["operator",f=>f.approval.operator=Wallet.createRandom().address],["gas cap",f=>f.maxGasWei=1n],["gas balance",f=>f.balance=1n]])test("reject changed "+name,async()=>{const f=await fixture();mutate(f);assert.throws(()=>assertNativeSignedTransaction(f));});

test("unresolved manual payment blocks operator across jobs",async()=>{const operator=Wallet.createRandom().address;const client={query:async(sql,args)=>{assert.match(sql,/state IN \('prepared','submitted'\)/);assert.deepEqual(args,[operator.toLowerCase()]);return {rows:[{job_id:"other-job"}]};}};await assert.rejects(assertNoUnresolvedLocalOperator(client,operator),/unresolved local settlement/);});
test("operator with no unresolved local reservations passes guard",async()=>{const operator=Wallet.createRandom().address;await assertNoUnresolvedLocalOperator({query:async()=>({rows:[]})},operator);});
