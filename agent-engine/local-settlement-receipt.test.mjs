import test from "node:test";
import assert from "node:assert/strict";
import {Interface,Wallet,AbiCoder,solidityPacked,id} from "ethers";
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

const manager="0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3";
const delegationABI=new Interface(["function redeemDelegations(bytes[],bytes32[],bytes[])"]);
const redeemedTopic=id("RedeemedDelegation(address,address,(address,address,bytes32,(address,bytes,bytes)[],uint256,bytes))");
function delegatedFixture(batch=false){
 const f=fixture(),a=f.args.approval,call=f.tx.data;
 const execution=batch?AbiCoder.defaultAbiCoder().encode(["tuple(address,uint256,bytes)[]"],[[[a.vault,0n,call]]]):solidityPacked(["address","uint256","bytes"],[a.vault,0n,call]);
 f.mode=batch?"0x01"+"00".repeat(31):"0x"+"00".repeat(32);
 f.execution=execution;f.tx.to=manager;f.receipt.to=manager;
 f.tx.data=delegationABI.encodeFunctionData("redeemDelegations",[["0x1234"],[f.mode],[execution]]);
 const operatorTopic="0x"+a.operator.slice(2).toLowerCase().padStart(64,"0");
 f.receipt.logs.push({address:manager,topics:[redeemedTopic,operatorTopic,operatorTopic],data:"0x"});
 return f;
}
for(const batch of [false,true])test("exact MetaMask delegated payment "+(batch?"single-item batch":"single call"),async()=>{const f=delegatedFixture(batch);assert.equal((await inspectLocalSettlement(f.args)).paymentConfirmed,true);});
for(const [name,mutate] of [
 ["unknown manager",f=>{f.tx.to=Wallet.createRandom().address;f.receipt.to=f.tx.to;}],
 ["wrong execution",f=>{f.tx.data=delegationABI.encodeFunctionData("redeemDelegations",[["0x1234"],[f.mode],["0x1234"]]);}],
 ["multiple executions",f=>{f.tx.data=delegationABI.encodeFunctionData("redeemDelegations",[["0x1234","0x1234"],[f.mode,f.mode],[f.execution,f.execution]]);}],
 ["missing redemption",f=>f.receipt.logs.pop()],
 ["wrong redeemer",f=>f.receipt.logs[1].topics[2]="0x"+"00".repeat(32)],
 ["wrong vault event",f=>f.receipt.logs[0].address=Wallet.createRandom().address],
 ["extra vault payment",f=>f.receipt.logs.push({address:f.args.approval.vault,...abi.encodeEventLog(abi.getEvent("NevoPayment"),[2,3,1])})],
 ["gas cap exceeded",f=>f.tx.gasLimit=100001n],
 ["wrong receipt destination",f=>f.receipt.to=f.args.approval.vault]
])test("reject delegated "+name,async()=>{const f=delegatedFixture();mutate(f);await assert.rejects(inspectLocalSettlement(f.args));});
