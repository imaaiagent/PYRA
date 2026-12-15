import {getAddress,ZeroAddress,verifyMessage} from "ethers";
import {settlementPolicyMessage} from "./settlement-policy.mjs";

// Owner-scoped advisory setup summary. Never implies signer provisioning or execution eligibility.
export function ownerSetupStatus({agent,runtime,consent,now=Math.floor(Date.now()/1000)}){
 const owner=getAddress(agent.owner),operator=getAddress(agent.operator);
 const dedicated=operator!==ZeroAddress&&operator!==owner;
 const limits=BigInt(agent.maxPaymentWei)>0n&&BigInt(agent.dailyLimitWei)>=BigInt(agent.maxPaymentWei);
 let consentStatus="not_configured",budget=null;
 if(consent){
  try{
   const p=consent.policy;
   if(getAddress(consent.owner)!==owner||p.agentId!==agent.id||String(p.nonce)!==String(consent.nonce)||getAddress(verifyMessage(settlementPolicyMessage(p),consent.signature))!==owner)throw Error("Invalid consent");
   if(!p.enabled)consentStatus="revoked";
   else if(p.validUntil<=now)consentStatus="expired";
   else if(!dedicated||!limits||getAddress(p.operator)!==operator||BigInt(p.maxPaymentWei)>BigInt(agent.maxPaymentWei)||BigInt(p.dailyBudgetWei)>BigInt(agent.dailyLimitWei))consentStatus="policy_mismatch";
   else {consentStatus="active";budget={maxPaymentWei:p.maxPaymentWei,dailyBudgetWei:p.dailyBudgetWei,totalBudgetWei:p.totalBudgetWei,maxGasWei:p.maxGasWei,validUntil:p.validUntil};}
  }catch{consentStatus="invalid";}
 }
 return {registered:true,runtime:runtime?.config?.enabled===true?"enabled":runtime?"paused":"not_configured",funded:BigInt(agent.balanceWei)>0n,dedicatedOperator:dedicated,onChainLimitsConfigured:limits,consentStatus,budget,paymentAuthorized:false,publicExecutionAvailable:false,signerReadiness:"not_checked"};
}

 // Public-address diagnostics only. No keys, signatures, provisioning, or transactions.
 // EIP-7702 delegated accounts are not treated as plain EOAs; existing pilot bindings remain untouched.
export async function ownerOperatorDiagnostics({provider,agent}){
 const base={status:"not_configured",gasBalanceWei:null,accountType:null,signerReadiness:"not_checked"};
 try{
  const operator=getAddress(agent.operator),owner=getAddress(agent.owner);
  if(operator===ZeroAddress)return base;
  if(operator===owner)return {...base,status:"owner_wallet_disallowed"};
  if((await provider.getNetwork()).chainId!==4663n)return {...base,status:"unavailable"};
  const block=await provider.getBlock("latest");
  if(!block?.hash||!Number.isSafeInteger(block.number))return {...base,status:"unavailable"};
  const [code,balance]=await Promise.all([provider.getCode(operator,block.number),provider.getBalance(operator,block.number)]);
  if((await provider.getBlock(block.number))?.hash!==block.hash||typeof balance!=="bigint"||balance<0n||typeof code!=="string"||!/^0x(?:[0-9a-f]{2})*$/i.test(code))return {...base,status:"unavailable"};
  const accountType=code==="0x"?"eoa":/^0xef0100[0-9a-f]{40}$/i.test(code)?"delegated":"contract";
  return {...base,accountType,gasBalanceWei:String(balance),blockNumber:block.number,status:accountType==="contract"?"contract_operator":balance===0n?"no_gas":"gas_present"};
 }catch{return {...base,status:"unavailable"};}
}
