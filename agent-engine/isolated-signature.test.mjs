import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,Transaction,Interface,toBeHex} from "ethers";
import {decodeDerSignature,isolatedSettlementDigest,assembleIsolatedSettlement} from "./isolated-signature.mjs";
const N=0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n,abi=new Interface(["function pay(uint256,uint256,uint256)"]);
function der(r,s){
 const integer=x=>{let b=Buffer.from(toBeHex(x).slice(2),"hex");if(b[0]&128)b=Buffer.concat([Buffer.from([0]),b]);return Buffer.concat([Buffer.from([2,b.length]),b]);};
 const body=Buffer.concat([integer(r),integer(s)]);return Buffer.concat([Buffer.from([48,body.length]),body]);
}
function fixture(){
 const wallet=Wallet.createRandom(),expected={vault:"0x"+"11".repeat(20),operator:wallet.address,payer:2n,worker:1n,reward:1000n,maxRewardWei:1000n,maxGasWei:1000000n,operatorBalanceWei:1000000n,nonce:2};
 const request={type:2,chainId:4663,to:expected.vault,nonce:2,value:0n,data:abi.encodeFunctionData("pay",[2n,1n,1000n]),gasLimit:50000n,maxFeePerGas:10n,maxPriorityFeePerGas:1n,accessList:[]};
 const tx=Transaction.from(request),unsigned=tx.unsignedSerialized,sig=wallet.signingKey.sign(tx.unsignedHash);
 return {wallet,expected,request,unsigned,sig};
}
test("exact envelope digest and canonical signature match ethers offline reference",async()=>{
 const f=fixture();assert.equal(isolatedSettlementDigest(f.unsigned,f.expected),Transaction.from(f.request).unsignedHash);
 const proof=assembleIsolatedSettlement(f.unsigned,der(BigInt(f.sig.r),BigInt(f.sig.s)),f.expected);
 const reference=await f.wallet.signTransaction(f.request);assert.equal(proof.raw,reference);assert.equal(proof.hash,Transaction.from(reference).hash);assert.equal(proof.nonce,2);
});
test("high-s DER normalized with correct recovery parity",()=>{
 const f=fixture(),high=N-BigInt(f.sig.s);
 const a=assembleIsolatedSettlement(f.unsigned,der(BigInt(f.sig.r),high),f.expected);
 const b=assembleIsolatedSettlement(f.unsigned,der(BigInt(f.sig.r),BigInt(f.sig.s)),f.expected);
 assert.deepEqual(a,b);
});
test("reject wrong chain, destination, calldata, value, nonce, gas and access list before digest",()=>{
 const f=fixture();
 for(const change of [{chainId:1},{to:"0x"+"22".repeat(20)},{data:"0x"},{data:abi.encodeFunctionData("pay",[2n,3n,1000n])},{data:abi.encodeFunctionData("pay",[2n,1n,1001n])},{value:1n},{nonce:3},{gasLimit:200000n},{maxFeePerGas:100n},{accessList:[{address:f.expected.vault,storageKeys:[]}]}]){
  assert.throws(()=>isolatedSettlementDigest(Transaction.from({...f.request,...change}).unsignedSerialized,f.expected));
 }
 for(const change of [{operatorBalanceWei:1n},{maxGasWei:1n},{maxRewardWei:999n},{worker:2n},{nonce:3}]){
  assert.throws(()=>isolatedSettlementDigest(f.unsigned,{...f.expected,...change}));
 }
});
test("reject wrong signer or signature for another transaction",()=>{
 const f=fixture(),other=Wallet.createRandom().signingKey.sign(Transaction.from(f.request).unsignedHash);
 assert.throws(()=>assembleIsolatedSettlement(f.unsigned,der(BigInt(other.r),BigInt(other.s)),f.expected));
 const changed=f.wallet.signingKey.sign(Transaction.from({...f.request,nonce:3}).unsignedHash);
 assert.throws(()=>assembleIsolatedSettlement(f.unsigned,der(BigInt(changed.r),BigInt(changed.s)),f.expected));
});
test("reject malformed DER, negative, zero, nonminimal, out-of-range and trailing bytes",()=>{
 for(const bytes of ["3006020100020101","3006020180020101","300702020001020101","300602010102010100","308106020101020101","3006020101020100"]){assert.throws(()=>decodeDerSignature(Buffer.from(bytes,"hex")));}
 assert.throws(()=>decodeDerSignature(der(N,1n)));assert.throws(()=>decodeDerSignature(der(1n,N)));
 assert.deepEqual(decodeDerSignature(der(1n,1n)),{r:1n,s:1n});
});
