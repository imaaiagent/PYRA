import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import { Contract, Transaction, getAddress, ZeroAddress } from "ethers";
const VAULT=robinhoodVaultAddress();
const ABI=["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)","function pay(uint256,uint256,uint256)","event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"];
// Preparation only. Caller must persist the signed bytes and hash atomically before broadcast.
export async function preparePayment({provider,signer,from,to,amount,nonce}){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 if(typeof amount!=="bigint"||amount<=0n||from===to||!Number.isSafeInteger(nonce)||nonce<0)throw Error("Invalid payment");
 const operator=getAddress(await signer.getAddress());
 const vault=new Contract(VAULT,ABI,provider);
 const [a,b]=await Promise.all([vault.agents(from),vault.agents(to)]);
 if(a.owner===ZeroAddress||b.owner===ZeroAddress||getAddress(a.operator)!==operator||getAddress(a.owner)===operator)throw Error("Operator not authorized");
 await vault.pay.staticCall(from,to,amount,{from:operator});
 const request=await vault.pay.populateTransaction(from,to,amount);
 const populated=await signer.populateTransaction({...request,nonce,chainId:4663});
 const raw=await signer.signTransaction(populated);
 const tx=Transaction.from(raw);
 return {raw,hash:tx.hash,nonce,operator:operator.toLowerCase()};
}
export async function reconcilePayment(provider,{hash,from,to,amount}){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const receipt=await provider.getTransactionReceipt(hash);
 if(!receipt)return {status:"uncertain"};
 if(receipt.status!==1)return {status:"failed"};
 const vault=new Contract(VAULT,ABI,provider);
 for(const log of receipt.logs){
  if(log.address.toLowerCase()!==VAULT.toLowerCase())continue;
  try{const e=vault.interface.parseLog(log);if(e?.name==="NevoPayment"&&e.args[0]===BigInt(from)&&e.args[1]===BigInt(to)&&e.args[2]===BigInt(amount))return {status:"confirmed",block:receipt.blockNumber};}catch{}
 }
 return {status:"uncertain"};
}
