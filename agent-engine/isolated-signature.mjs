import {Transaction,Interface,Signature,getAddress,recoverAddress,toBeHex,ZeroAddress} from "ethers";
const N=0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const ABI=new Interface(["function pay(uint256,uint256,uint256)"]);
const fail=()=>Error("Invalid isolated settlement signature or envelope");
const uint=(v)=>{if(typeof v!=="bigint"||v<=0n||v>=2n**256n)throw fail();return v;};
// Strict DER parsing for secp256k1 only. No arbitrary payload signing API.
export function decodeDerSignature(der){
 if(!(der instanceof Uint8Array)||der.length<8||der.length>72||der[0]!==0x30||der[1]!==der.length-2)throw fail();
 let offset=2;
 function integer(){
  if(der[offset++]!==2)throw fail();
  const len=der[offset++];
  if(!len||len>33||offset+len>der.length)throw fail();
  const bytes=der.subarray(offset,offset+len);offset+=len;
  if((bytes[0]&128)!==0||(len>1&&bytes[0]===0&&(bytes[1]&128)===0))throw fail();
  const value=BigInt("0x"+Buffer.from(bytes).toString("hex"));
  if(value<=0n||value>=N)throw fail();
  return value;
 }
 const r=integer(),s=integer();
 if(offset!==der.length)throw fail();
 return {r,s:s>N/2n?N-s:s};
}
function envelope(unsigned,expected){
 if(typeof unsigned!=="string"||!/^0x02[0-9a-f]+$/i.test(unsigned)||unsigned.length>4096)throw fail();
 const tx=Transaction.from(unsigned),vault=getAddress(expected.vault),operator=getAddress(expected.operator),payer=uint(expected.payer),worker=uint(expected.worker),reward=uint(expected.reward),gasCap=uint(expected.maxGasWei),balance=uint(expected.operatorBalanceWei);
 if(vault===ZeroAddress||operator===ZeroAddress||operator===vault||payer===worker||reward>uint(expected.maxRewardWei)||!Number.isSafeInteger(expected.nonce)||expected.nonce<0)throw fail();
 if(tx.isSigned()||tx.type!==2||tx.chainId!==4663n||tx.to!==vault||tx.value!==0n||tx.nonce!==expected.nonce||tx.data!==ABI.encodeFunctionData("pay",[payer,worker,reward])||tx.accessList?.length!==0||tx.unsignedSerialized.toLowerCase()!==unsigned.toLowerCase())throw fail();
 const fee=uint(tx.maxFeePerGas),priority=tx.maxPriorityFeePerGas,gas=uint(tx.gasLimit);
 if(typeof priority!=="bigint"||priority<0n||priority>fee||gas*fee>gasCap||gas*fee>balance)throw fail();
 return {tx,operator};
}
// Offline-only adapter building blocks. Expected values must come from trusted locked
// settlement state, never from a client. This module does not validate consent, reserve
// funds, call a signer, submit transactions, or expose an endpoint.
export function isolatedSettlementDigest(unsigned,expected){
 try{return envelope(unsigned,expected).tx.unsignedHash;}catch{throw fail();}
}
export function assembleIsolatedSettlement(unsigned,der,expected){
 try{
  const {tx,operator}=envelope(unsigned,expected),{r,s}=decodeDerSignature(der);
  for(const yParity of [0,1]){
   const signature=Signature.from({r:toBeHex(r,32),s:toBeHex(s,32),yParity});
   let recovered;try{recovered=recoverAddress(tx.unsignedHash,signature);}catch{continue;}
   if(recovered!==operator)continue;
   tx.signature=signature;
   const parsed=Transaction.from(tx.serialized);
   if(parsed.from!==operator||parsed.unsignedSerialized!==tx.unsignedSerialized||parsed.hash!==tx.hash)throw fail();
   return {raw:parsed.serialized,hash:parsed.hash,operator:operator.toLowerCase(),nonce:parsed.nonce};
  }
  throw fail();
 }catch{throw fail();}
}
