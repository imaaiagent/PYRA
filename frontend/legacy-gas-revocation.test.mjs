import test from "node:test";import assert from "node:assert/strict";import {Interface,keccak256,ZeroAddress} from "ethers";import {buildLegacyGasRevocation,verifyRevocationEvent,inspectLegacyEscrowWithdrawal,verifyEscrowWithdrawalEvent} from "./src/legacy-gas-revocation.js";
const a=n=>"0x"+String(n).repeat(40);
const input={agentId:"2",owner:a(1),router:a(2),vault:a(3),gasWallet:a(4),codeHash:"0x"+"ab".repeat(32),epoch:1n,relayer:a(5),bounty:5n,escrow:5n,policyOwner:a(1),operator:a(2)};
const abi=new Interface(["function revoke(uint256 payer)","event PolicyRevoked(uint256 indexed payer,uint256 indexed epoch)"]);
test("revocation never changes operator, funds escrow or creates payment authorization",()=>{const p=buildLegacyGasRevocation(input);assert.equal(p.transaction.to,input.router);assert.equal(p.transaction.value,"0x0");assert.equal(abi.decodeFunctionData("revoke",p.transaction.data)[0],2n);assert.equal(p.paymentAuthorized,false);assert.equal(p.escrowWei,"5");for(const change of [{agentId:"3"},{operator:a(5)},{policyOwner:a(5)},{bounty:0n},{gasWallet:a(1)}])assert.throws(()=>buildLegacyGasRevocation({...input,...change}));});
test("verify exact owner revoke and next epoch event",()=>{const plan=buildLegacyGasRevocation(input),event=abi.encodeEventLog(abi.getEvent("PolicyRevoked"),[2n,2n]),receipt={status:1,logs:[{address:plan.router,...event}]},actual={from:plan.owner,to:plan.router,chainId:4663n,value:0n,data:plan.transaction.data};verifyRevocationEvent({plan,receipt,actual});for(const change of [{from:a(5)},{value:1n},{data:"0x"},{chainId:1n}])assert.throws(()=>verifyRevocationEvent({plan,receipt,actual:{...actual,...change}}));assert.throws(()=>verifyRevocationEvent({plan,actual,receipt:{...receipt,logs:[]}}));});

test("escrow withdrawal is owner-only, exact amount, zero attached value and disabled gas policy",async()=>{
 const code="0x6000",args={...input,codeHash:keccak256(code)},block={number:10,hash:"0x"+"11".repeat(32)};
 let relayer=ZeroAddress,bounty=0n,escrow=5n;
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>block,getCode:async address=>address===args.gasWallet?"0x":code,estimateGas:async tx=>{assert.equal(tx.from,args.owner);assert.equal(tx.value,"0x0");return 3n;},getFeeData:async()=>({gasPrice:1n,maxFeePerGas:1n})};
 const contractFactory=address=>address===args.vault?{agents:async()=>({owner:args.owner,operator:args.router})}:{vault:async()=>args.vault,policy:async()=>({owner:args.owner,epoch:2n}),gasPolicies:async()=>({relayer,bounty}),gasBalances:async()=>escrow};
 const plan=await inspectLegacyEscrowWithdrawal({...args,provider,contractFactory});
 const w=new Interface(["function withdrawGas(uint256 payer,uint256 amount)","event GasWithdrawn(uint256 indexed payer,address indexed owner,uint256 amount)"]);
 assert.equal(plan.status,"withdrawal_available");assert.equal(plan.amountWei,"5");assert.equal(plan.estimatedFeeWei,"3");assert.equal(plan.suggestedFeeEnvelopeWei,"3");assert.equal(plan.economical,true);
 const high=await inspectLegacyEscrowWithdrawal({...args,provider:{...provider,getFeeData:async()=>({gasPrice:1n,maxFeePerGas:20n})},contractFactory});assert.equal(high.estimatedFeeWei,"3");assert.equal(high.suggestedFeeEnvelopeWei,"60");assert.equal(high.economical,false);
 const missing=await inspectLegacyEscrowWithdrawal({...args,provider:{...provider,getFeeData:async()=>({maxFeePerGas:1n})},contractFactory});assert.equal(missing.estimatedFeeWei,null);assert.equal(missing.economical,false);assert.equal(plan.paymentAuthorized,false);assert.deepEqual(Array.from(w.decodeFunctionData("withdrawGas",plan.transaction.data)),[2n,5n]);
 const actual={chainId:4663n,from:plan.owner,to:plan.router,value:0n,data:plan.transaction.data};
 const event=(owner,amount)=>({address:plan.router,...w.encodeEventLog(w.getEvent("GasWithdrawn"),[2n,owner,amount])});
 const receipt={status:1,logs:[event(plan.owner,5n)]};
 verifyEscrowWithdrawalEvent({plan,receipt,actual});
 for(const change of [{from:a(6)},{value:1n},{data:w.encodeFunctionData("withdrawGas",[2n,4n])},{chainId:1n}])assert.throws(()=>verifyEscrowWithdrawalEvent({plan,receipt,actual:{...actual,...change}}));
 for(const logs of [[],[event(a(6),5n)],[event(plan.owner,4n)],[...receipt.logs,...receipt.logs]])assert.throws(()=>verifyEscrowWithdrawalEvent({plan,actual,receipt:{...receipt,logs}}));
 escrow=0n;assert.equal((await inspectLegacyEscrowWithdrawal({...args,provider,contractFactory})).status,"no_escrow");
 escrow=5n;relayer=a(5);bounty=1n;await assert.rejects(inspectLegacyEscrowWithdrawal({...args,provider,contractFactory}),/Disable old gas policy/);
});
