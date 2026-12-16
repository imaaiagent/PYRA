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

// Arbitrum Nitro includes parent posting costs in total child-chain gas.
// https://docs.arbitrum.io/arbitrum-essentials/how-to-estimate-gas
// https://docs.robinhood.com/chain/connecting/
// This checks historical EIP-1559 receipts, not future execution permission.
// No signing, simulation of a spend, or provider write is performed.
const q=x=>{if(typeof x!=="string"||!/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(x)||x.length>66)throw Error("Invalid RPC quantity");return BigInt(x);};
const h=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
export async function auditStandardMainnetFeeReceipt({provider,txHash}){
 if(!h(txHash)||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid fee audit target");
 const [tx,r]=await Promise.all([provider.send("eth_getTransactionByHash",[txHash]),provider.send("eth_getTransactionReceipt",[txHash])]);
 if(!tx||!r||tx.hash!==txHash||r.transactionHash!==txHash||!h(r.blockHash)||tx.blockHash!==r.blockHash||
 tx.blockNumber!==r.blockNumber||q(tx.type)!==2n||q(r.type)!==2n||q(tx.chainId)!==4663n)throw Error("Invalid fee receipt binding");
 const blockNumber=Number(q(r.blockNumber));
 if(!Number.isSafeInteger(blockNumber)||blockNumber<1)throw Error("Invalid receipt block");
 const head=await provider.getBlock("latest"),block=await provider.getBlock(blockNumber);
 if(!head?.hash||!Number.isSafeInteger(head.number)||head.number-blockNumber+1<12||block?.hash!==r.blockHash)throw Error("Unconfirmed or noncanonical receipt");
 const gasLimit=q(tx.gas),maxFeePerGas=q(tx.maxFeePerGas),priority=q(tx.maxPriorityFeePerGas),gasUsed=q(r.gasUsed),price=q(r.effectiveGasPrice),parentGas=q(r.gasUsedForL1);
 if(gasLimit===0n||maxFeePerGas===0n||priority>maxFeePerGas||gasUsed===0n||gasUsed>gasLimit||price>maxFeePerGas||parentGas>gasUsed||![0n,1n].includes(q(r.status)))throw Error("Receipt exceeds signed fee envelope");
 const fee=gasUsed*price,cap=gasLimit*maxFeePerGas;
 if((await provider.getBlock(blockNumber))?.hash!==r.blockHash||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Canonical block changed");
 return {status:"historical_fee_envelope_observed",txHash,block:blockNumber,gasLimit:String(gasLimit),gasUsed:String(gasUsed),parentGasUsed:String(parentGas),executionGasUsed:String(gasUsed-parentGas),effectiveGasPriceWei:String(price),actualFeeWei:String(fee),signedFeeCapWei:String(cap),receiptWithinCap:true,mainnetFeeBoundVerified:false,paymentAuthorized:false,broadcast:false};
}

// Pre-consent budgeting using a confirmed historical payment and current
// EIP-1559 fee data. The historical gas limit is a reference, NOT a bound
// on the new router call. Exact-voucher simulation remains mandatory.
export async function previewStandardMainnetBudget({provider,txHash,proposedGasCapWei}){
 if(typeof proposedGasCapWei!=="string"||! /^[1-9][0-9]{0,77}$/.test(proposedGasCapWei))throw Error("Invalid proposed cap");
 const previous=await auditStandardMainnetFeeReceipt({provider,txHash});
 const head=await provider.getBlock("latest"),fees=await provider.getFeeData();
 if(!head?.hash||!Number.isSafeInteger(head.number)||!Number.isSafeInteger(head.timestamp)||typeof head.baseFeePerGas!=="bigint"||head.baseFeePerGas<=0n||
 typeof fees.maxFeePerGas!=="bigint"||fees.maxFeePerGas<head.baseFeePerGas||
 typeof fees.maxPriorityFeePerGas!=="bigint"||fees.maxPriorityFeePerGas<0n||fees.maxPriorityFeePerGas>fees.maxFeePerGas)throw Error("Current fees unavailable");
 const historicalLimit=BigInt(previous.gasLimit),referenceGasLimit=(historicalLimit*120n+99n)/100n,referenceEnvelope=referenceGasLimit*fees.maxFeePerGas,cap=BigInt(proposedGasCapWei);
 const latest=await provider.getBlock("latest");
 if(!latest?.hash||latest.number<head.number||latest.timestamp<head.timestamp||latest.timestamp-head.timestamp>15||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Stale fee sample");
 return {status:"historical_reference_budget_observed",historicalTxHash:txHash,historicalActualFeeWei:previous.actualFeeWei,historicalGasLimit:previous.gasLimit,referenceGasLimit:String(referenceGasLimit),currentMaxFeePerGasWei:String(fees.maxFeePerGas),referenceEnvelopeWei:String(referenceEnvelope),proposedGasCapWei,referenceWithinProposedCap:referenceEnvelope<=cap,block:head.number,blockHash:head.hash,exactSettlementQuote:false,mainnetFeeBoundVerified:false,paymentAuthorized:false,broadcast:false,executionReady:false};
}


// Keep the signed worst-case fee at or below the owner's hard cap.
// A lower maxFee is acceptable only with at least 25% base-fee headroom
// plus the RPC-recommended priority fee. Never shrink the gas limit.
export function selectBudgetedFee({gasLimit,baseFee,maxFeePerGas,maxPriorityFeePerGas,ownerCap}){
 if([gasLimit,baseFee,maxFeePerGas,maxPriorityFeePerGas,ownerCap].some(x=>typeof x!=="bigint")||gasLimit<=0n||baseFee<=0n||maxFeePerGas<baseFee||maxPriorityFeePerGas<0n||maxPriorityFeePerGas>maxFeePerGas||ownerCap<=0n)throw Error("Invalid fee inputs");
 const affordable=ownerCap/gasLimit;
 const selected=affordable<maxFeePerGas?affordable:maxFeePerGas;
 const minimum=(baseFee*125n+99n)/100n+maxPriorityFeePerGas;
 return {covered:selected>=minimum,selectedMaxFeePerGas:selected,minimumMaxFeePerGas:minimum,maximumFeeWei:gasLimit*selected};
}

// Conservative pre-reservation planning, never a guarantee of exact gas.
// The observed settlement floor must be configured from real settlement
// evidence; a cheap router view or unrelated historical payment is not enough.
export async function reviewDynamicGasBudget({provider,gasWallet,observedSettlementGasUnits,ownerGasCapWei,adaptiveFeeCap=false}){
 if(!/^[1-9][0-9]{0,9}$/.test(observedSettlementGasUnits||"")||! /^[1-9][0-9]{0,77}$/.test(ownerGasCapWei||"")||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid dynamic gas budget");
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.timestamp)||typeof head.baseFeePerGas!=="bigint"||head.baseFeePerGas<=0n)throw Error("Missing fee sample");
 const [price,balance]=await Promise.all([provider.getFeeData(),provider.getBalance(gasWallet,head.number)]);
 if(typeof price.maxFeePerGas!=="bigint"||price.maxFeePerGas<head.baseFeePerGas||typeof price.maxPriorityFeePerGas!=="bigint"||price.maxPriorityFeePerGas<0n||price.maxPriorityFeePerGas>price.maxFeePerGas||typeof balance!=="bigint"||balance<0n)throw Error("Invalid fee sample");
 const units=BigInt(observedSettlementGasUnits),gasLimit=(units*120n+99n)/100n,cap=BigInt(ownerGasCapWei),envelope=gasLimit*price.maxFeePerGas;
 const selected=adaptiveFeeCap?selectBudgetedFee({gasLimit,baseFee:head.baseFeePerGas,maxFeePerGas:price.maxFeePerGas,maxPriorityFeePerGas:price.maxPriorityFeePerGas,ownerCap:cap}):null;
 const latest=await provider.getBlock("latest");
 if(!latest?.hash||latest.number<head.number||latest.timestamp<head.timestamp||latest.timestamp-head.timestamp>15||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Stale fee sample");
 return {status:(selected?!selected.covered:envelope>cap)?"waiting_for_gas_budget":balance<cap?"waiting_for_gas_funding":"planning_budget_covered",observedSettlementGasUnits,planningGasLimit:String(gasLimit),currentMaxFeePerGasWei:String(price.maxFeePerGas),planningEnvelopeWei:String(selected?.maximumFeeWei??envelope),recommendedEnvelopeWei:String(envelope),selectedMaxFeePerGasWei:String(selected?.selectedMaxFeePerGas??price.maxFeePerGas),minimumMaxFeePerGasWei:selected?String(selected.minimumMaxFeePerGas):null,adaptiveFeeCap,ownerGasCapWei,gasWalletBalanceWei:String(balance),block:head.number,exactSettlementQuote:false,paymentAuthorized:false,broadcast:false};
}
