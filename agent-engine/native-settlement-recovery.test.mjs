import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,Transaction,Interface} from "ethers";
import {recoverNativePayment} from "./native-settlement-recovery.mjs";
async function fixture(){
 const signer=Wallet.createRandom(),vaultAddress=Wallet.createRandom().address,owner=Wallet.createRandom().address,jobId="12345678-1234-4234-8234-123456789abc";
 const approval={jobId,vault:vaultAddress,owner,operator:signer.address,payerAgent:"2",workerAgent:"1",rewardWei:"10000000000000",resultDigest:"a".repeat(64),validUntil:1800000600};
 const abi=new Interface(["function pay(uint256,uint256,uint256)"]);
 const raw=await signer.signTransaction({chainId:4663,nonce:4,to:vaultAddress,value:0,data:abi.encodeFunctionData("pay",[2,1,approval.rewardWei]),gasLimit:50000,gasPrice:1,type:0});
 const j={id:jobId,job_status:"approved",payer_agent:"2",worker_agent:"1",reward_wei:approval.rewardWei,result:{digest:approval.resultDigest},status:"signed",tx_hash:Transaction.from(raw).hash,signed_transaction:raw,operator_address:signer.address,nonce:"4",approval,result_digest:approval.resultDigest,today:true};
 const calls=[],state={status:"uncertain",confirmations:12,broadcasts:0};
 const c={query:async(sql,args)=>{calls.push({sql,args});if(sql.startsWith("SELECT j.id"))return {rows:[j]};return {rowCount:1};},release:()=>{}};
 const args={pool:{connect:async()=>c},provider:{getNetwork:async()=>({chainId:4663n}),getTransactionReceipt:async()=>({confirmations:async()=>state.confirmations}),broadcastTransaction:async()=>{state.broadcasts++;}},vaultAddress,jobId,env:{},clock:()=>1800000000,reconcile:async()=>({status:state.status})};
 return {args,j,calls,state};
}
test("paused recovery never broadcasts",async()=>{const f=await fixture();const r=await recoverNativePayment(f.args);assert.equal(r.status,"uncertain");assert.equal(f.state.broadcasts,0);});
test("confirmed receipt with 12 confirmations completes job even while paused",async()=>{const f=await fixture();f.state.status="confirmed";assert.equal((await recoverNativePayment(f.args)).status,"confirmed");assert.ok(f.calls.some(x=>x.sql.includes("status='completed'")));});
test("unfinalized receipt cannot complete job",async()=>{const f=await fixture();f.state.status="confirmed";f.state.confirmations=11;assert.equal((await recoverNativePayment(f.args)).status,"uncertain");assert.ok(!f.calls.some(x=>x.sql.includes("status='completed'")));});
test("changed result binding rejected",async()=>{const f=await fixture();f.j.result.digest="b".repeat(64);await assert.rejects(recoverNativePayment(f.args),/binding mismatch/);});
test("failed receipt cannot complete job",async()=>{const f=await fixture();f.state.status="failed";assert.equal((await recoverNativePayment(f.args)).status,"failed");assert.ok(!f.calls.some(x=>x.sql.includes("status='completed'")));});
