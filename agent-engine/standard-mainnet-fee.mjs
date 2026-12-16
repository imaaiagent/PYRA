import {Interface,getAddress,keccak256} from "ethers";
// Arbitrum NodeInterface is virtual: do not require getCode at 0xc8.
// Probe a harmless view call, not a live settlement or signed transaction.
const node="0x00000000000000000000000000000000000000c8";
const abi=new Interface(["function gasEstimateComponents(address to,bool contractCreation,bytes data) returns(uint64 gasEstimate,uint64 gasEstimateForL1,uint256 baseFee,uint256 l1BaseFeeEstimate)"]);
const view=new Interface(["function vault() view returns(address)"]);
export async function probeStandardMainnetFee({provider,router,vault,routerCodeHash}){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.number))throw Error("Missing canonical block");
 const code=await provider.getCode(router,head.number);
 if(code==="0x"||keccak256(code)!==routerCodeHash)throw Error("Router code mismatch");
 const tag="0x"+head.number.toString(16),data=view.encodeFunctionData("vault"),raw=await provider.send("eth_call",[{to:router,data},tag]);
 if(getAddress(view.decodeFunctionResult("vault",raw)[0])!==getAddress(vault))throw Error("Router vault mismatch");
 let result;
 try{
 const out=await provider.send("eth_call",[{to:node,data:abi.encodeFunctionData("gasEstimateComponents",[router,false,data])},tag]);
 const [total,l1,base,parent]=abi.decodeFunctionResult("gasEstimateComponents",out);
 if(total<=0n||l1>total||base<=0n)throw Error("Invalid fee components");
 result={status:"fee_components_observed",totalGasEstimate:String(total),parentGasEstimate:String(l1),executionGasEstimate:String(total-l1),baseFeeWei:String(base),parentBaseFeeEstimateWei:String(parent),estimatedFeeWei:String(total*base)};
 }catch{
 result={status:"fee_components_unavailable"};
 }
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Canonical block changed");
 // This is capability evidence only. Do not convert an estimate into a
 // guaranteed full-fee bound or assume that zero additional fee is safe.
 return {...result,chainId:4663,block:head.number,blockHash:head.hash,probe:"router_vault_readonly",mainnetFeeBoundVerified:false,paymentAuthorized:false,broadcast:false};
}
