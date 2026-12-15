import {parseEther} from "ethers";
export const PILOT_MAX="0.00001",PILOT_DAILY="0.00003";
function amount(value){
 if(typeof value!=="string"||value.length>21||! /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,18})?$/.test(value))throw Error("Enter an ETH amount with up to 18 decimal places");
 return parseEther(value);
}
export function parsePilotLimits(max,daily){
 const maxPayment=amount(max),dailyLimit=amount(daily);
 if(maxPayment<=0n||dailyLimit<maxPayment||maxPayment>parseEther(PILOT_MAX)||dailyLimit>parseEther(PILOT_DAILY))throw Error("Use positive limits within the pilot caps; daily limit must cover one payment");
 return {maxPayment,dailyLimit};
}
export function assertReviewedPolicy(review,{agentId,owner,operator,maxPayment,dailyLimit,currentOperator,currentMax,currentDaily}){
 if(!review||review.agentId!==String(agentId)||review.owner!==owner.toLowerCase()||review.address!==operator||review.maxPayment!==String(maxPayment)||review.dailyLimit!==String(dailyLimit)||review.currentOperator!==currentOperator||review.currentMax!==String(currentMax)||review.currentDaily!==String(currentDaily))throw Error("Policy or account changed. Review the operator and limits again.");
}
