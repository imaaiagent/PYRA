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
