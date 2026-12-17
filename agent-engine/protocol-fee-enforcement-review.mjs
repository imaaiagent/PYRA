import {Interface,Transaction,ZeroHash,getAddress} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {normalizeFeeIdentity} from "./protocol-fee-wallet-binding.mjs";
const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline) voucher,bytes signature)"]);
const addr=x=>getAddress(x).toLowerCase();
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,providerEnforcementVerified:false};
// Offline review only: no RPC, credentials, signing or submission transport.
// All cases use intrinsic-invalid gas and an empty voucher signature.
export function buildFeeEnforcementCases({binding,legacy}){
 const b=normalizeFeeIdentity(binding,legacy),fee=BigInt(b.feeWei);
 const tx={type:2,chainId:4663,to:addr(d.routeAddress),value:fee,nonce:0,gasLimit:1n,maxFeePerGas:1n,maxPriorityFeePerGas:0n,data:abi.encodeFunctionData("settleWithFee",[[ZeroHash,0n,0n,0n,ZeroHash,0n,0n],"0x"])};
 return [{name:"exact_fee_shape",allow:true,tx},{name:"legacy_route",allow:false,tx:{...tx,to:addr(d.router)}},{name:"wrong_recipient",allow:false,tx:{...tx,to:b.owner}},{name:"wrong_chain",allow:false,tx:{...tx,chainId:1}},{name:"zero_value",allow:false,tx:{...tx,value:0n}},{name:"wrong_fee",allow:false,tx:{...tx,value:fee+1n}},{name:"wrong_function",allow:false,tx:{...tx,data:"0x"}}];
}
// A successful mock or recorded result is not evidence of live enforcement.
// Only an exact signed synthetic envelope or explicit policy_violation counts.
// Never emit signed bytes, provider messages or credentials.
export function reviewFeeEnforcementResponse({binding,legacy,caseName,httpStatus,response}){
 try{
 const b=normalizeFeeIdentity(binding,legacy),c=buildFeeEnforcementCases({binding:b,legacy}).find(x=>x.name===caseName);
 if(!c||!Number.isInteger(httpStatus)||httpStatus<100||httpStatus>599)return {...closed,status:"inconclusive"};
 const ok=httpStatus>=200&&httpStatus<300;
 if(!c.allow)return {...closed,status:ok?"unexpected_policy_allow":httpStatus>=400&&httpStatus<500&&(response?.code??response?.error?.code)==="policy_violation"?"policy_denial_shape_verified":"inconclusive"};
 if(!ok||response?.method!=="eth_signTransaction"||typeof response.data?.signed_transaction!=="string")return {...closed,status:"inconclusive"};
 const t=Transaction.from(response.data.signed_transaction);
 if(!t.isSigned()||addr(t.from)!==b.gasWallet||t.gasLimit!==1n||t.unsignedSerialized!==Transaction.from(c.tx).unsignedSerialized)return {...closed,status:"signed_response_mismatch"};
 return {...closed,status:"synthetic_signature_shape_verified"};
 }catch{return {...closed,status:"inconclusive"};}
}
