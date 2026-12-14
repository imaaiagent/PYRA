import test from "node:test";
import assert from "node:assert/strict";
import {Interface,Wallet} from "ethers";
import {inspectLocalSettlement} from "./local-settlement-receipt.mjs";
const abi=new Interface(["function pay(uint256,uint256,uint256)","event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
function fixture(){
 const approval={vault:Wallet.createRandom().address,operator:Wallet.createRandom().address,payerAgent:"2",workerAgent:"1",rewardWei:"10000000000000",validUntil:1800000600};
 const hash="0x"+"ab".repeat(32),blockHash="0x"+"cd".repeat(32);
 const tx={hash,chainId:4663n,to:approval.vault,from:approval.operator,value:0n,data:abi.encodeFunctionData("pay",[2,1,approval.rewardWei]),gasPrice:1n,gasLimit:50000n,blockNumber:101,blockHash};
 const log={address:approval.vault,...abi.encodeEventLog(abi.getEvent("NevoPayment"),[2,1,approval.rewardWei])};
 const receipt={hash,from:tx.from,to:tx.to,blockNumber:101,blockHash,status:1,logs:[log],confirmations:async()=>12};
 const block={hash:blockHash,timestamp:1800000001};
 const provider={getNetwork:async()=>({chainId:4663n}),getTransaction:async()=>tx,getTransactionReceipt:async()=>receipt,getBlock:async()=>block};
 return {args:{provider,approval,hash,attemptBlock:100,attemptTimestamp:1800000000,maxGasWei:100000n},tx,receipt,block};
}
test("canonical operator payment confirms",async()=>{const f=fixture();assert.equal((await inspectLocalSettlement(f.args)).paymentConfirmed,true);});
test("pending receipt",async()=>{const f=fixture();f.args.provider.getTransactionReceipt=async()=>null;assert.equal((await inspectLocalSettlement(f.args)).paymentConfirmed,false);});
test("failed transaction",async()=>{const f=fixture();f.receipt.status=0;assert.equal((await inspectLocalSettlement(f.args)).status,"failed");});
test("insufficient confirmations",async()=>{const f=fixture();f.receipt.confirmations=async()=>11;assert.equal((await inspectLocalSettlement(f.args)).status,"pending");});
for(const [name,mutate] of [["wrong operator",f=>f.tx.from=Wallet.createRandom().address],["wrong recipient",f=>f.tx.data=abi.encodeFunctionData("pay",[2,3,f.args.approval.rewardWei])],["wrong chain",f=>f.tx.chainId=1n],["wrong vault",f=>f.tx.to=Wallet.createRandom().address],["gas cap",f=>f.tx.gasLimit=100001n],["old receipt",f=>f.args.attemptBlock=102],["expired receipt",f=>f.block.timestamp=f.args.approval.validUntil+1],["noncanonical receipt",f=>f.block.hash="0x"+"11".repeat(32)],["missing event",f=>f.receipt.logs=[]],["duplicate event",f=>f.receipt.logs.push(f.receipt.logs[0])]])test("reject "+name,async()=>{const f=fixture();mutate(f);await assert.rejects(inspectLocalSettlement(f.args));});
