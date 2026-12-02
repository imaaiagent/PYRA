import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {fundingMessage,verifyFunding} from "./inference-funding.mjs";
const owner=Wallet.createRandom(),recipient=Wallet.createRandom(),other=Wallet.createRandom();
const txHash="0x"+"11".repeat(32),blockHash="0x"+"22".repeat(32);
async function fixture(){
 const input={agentId:"1",txHash,recipient:recipient.address};
 const tx={hash:txHash,chainId:99901n,blockNumber:100,blockHash,from:owner.address,to:recipient.address,data:"0x",value:1000n};
 const receipt={hash:txHash,status:1,blockNumber:100,blockHash,from:owner.address,to:recipient.address};
 const provider={getNetwork:async()=>({chainId:99901n}),getTransaction:async()=>tx,getTransactionReceipt:async()=>receipt,getBlockNumber:async()=>111,getBlock:async()=>({hash:blockHash}),getCode:async()=>"0x"};
 const vault={agents:async()=>({owner:owner.address})};
 return {...input,signature:await owner.signMessage(fundingMessage(input)),provider,vault,tx,receipt};
}
test("verified deposit binds signed claim to agent, recipient and canonical receipt",async()=>{
 const f=await fixture();const r=await verifyFunding(f);
 assert.equal(r.amountWei,"1000");assert.equal(r.agentId,"1");assert.equal(r.sender,owner.address.toLowerCase());assert.equal(r.recipient,recipient.address.toLowerCase());assert.equal(r.blockHash,blockHash);
});
test("reject failed transaction and insufficient confirmations",async()=>{
 const f=await fixture();f.receipt.status=0;await assert.rejects(verifyFunding(f),/Unconfirmed/);
 f.receipt.status=1;f.provider.getBlockNumber=async()=>110;await assert.rejects(verifyFunding(f),/confirmations/);
});
test("reject wrong chain, recipient, calldata and zero value",async()=>{
 const f=await fixture();f.provider.getNetwork=async()=>({chainId:1n});await assert.rejects(verifyFunding(f),/Wrong chain/);
 f.provider.getNetwork=async()=>({chainId:99901n});f.tx.to=other.address;await assert.rejects(verifyFunding(f),/qualifying/);
 f.tx.to=recipient.address;f.tx.data="0x1234";await assert.rejects(verifyFunding(f),/qualifying/);
 f.tx.data="0x";f.tx.value=0n;await assert.rejects(verifyFunding(f),/qualifying/);
});
test("reject mismatched signer and changed agent ownership",async()=>{
 const f=await fixture();const original=f.signature;f.signature=await other.signMessage(fundingMessage(f));await assert.rejects(verifyFunding(f),/Sender signature/);
 f.signature=original;f.vault.agents=async(id,opts)=>({owner:opts?owner.address:other.address});await assert.rejects(verifyFunding(f),/ownership mismatch/);
});
test("reject changed canonical block and contract recipient",async()=>{
 const f=await fixture();f.provider.getBlock=async()=>({hash:"0x"+"33".repeat(32)});await assert.rejects(verifyFunding(f),/block changed/);
 f.provider.getBlock=async()=>({hash:blockHash});f.provider.getCode=async()=>"0x6000";await assert.rejects(verifyFunding(f),/externally owned/);
});
test("reject replay of signature against a different agent",async()=>{
 const f=await fixture();await assert.rejects(verifyFunding({...f,agentId:"2"}),/Sender signature/);
});
