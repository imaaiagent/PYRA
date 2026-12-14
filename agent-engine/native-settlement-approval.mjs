import {getAddress,verifyMessage} from "ethers";
const uint=v=>typeof v==="string"&&/^[1-9][0-9]{0,77}$/.test(v)&&BigInt(v)<2n**256n;
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
export function nativeApprovalMessage(a){
 if(!uuid(a.jobId)||!uint(a.payerAgent)||!uint(a.workerAgent)||a.payerAgent===a.workerAgent||!uint(a.rewardWei)||BigInt(a.rewardWei)>10000000000000n||typeof a.resultDigest!=="string"||! /^[0-9a-f]{64}$/.test(a.resultDigest)||!Number.isSafeInteger(a.validUntil)||a.validUntil<=0)throw Error("Invalid native approval");
 const owner=getAddress(a.owner),operator=getAddress(a.operator),vault=getAddress(a.vault);
 if(owner===operator||/^0x0{40}$/i.test(operator)||/^0x0{40}$/i.test(vault))throw Error("Invalid native approval parties");
 return ["VERION native settlement approval v1","Chain: 4663","Vault: "+vault,"Owner: "+owner,"Operator: "+operator,"Job: "+a.jobId,"Payer: "+a.payerAgent,"Worker: "+a.workerAgent,"Reward wei: "+a.rewardWei,"Result digest: "+a.resultDigest,"Valid until: "+a.validUntil,"Single verified marketplace job only. No withdrawal authorization."].join("\n");
}
// Pure validation only; no transaction signing, broadcast or database writes.
export function validateNativeApproval({approval:a,signature,preview,agent,vault,now}){
 const message=nativeApprovalMessage(a);
 if(!Number.isSafeInteger(now)||a.validUntil<=now||a.validUntil>now+900)throw Error("Approval expiry outside pilot window");
 if(getAddress(a.vault)!==getAddress(vault)||getAddress(a.owner)!==getAddress(agent.owner)||getAddress(a.operator)!==getAddress(agent.operator)||getAddress(verifyMessage(message,signature))!==getAddress(agent.owner))throw Error("Native approval signer or binding mismatch");
 if(!preview?.checksPassed||!preview.evidenceVerified||preview.confirmations<12||preview.paymentAuthorized!==false||preview.paymentExecutionEnabled!==false||preview.jobId!==a.jobId||preview.payerAgent!==a.payerAgent||preview.workerAgent!==a.workerAgent||preview.rewardWei!==a.rewardWei||preview.resultDigest!==a.resultDigest)throw Error("Fresh matching preflight required");
 return Object.freeze({jobId:a.jobId,approvalValid:true,paymentAuthorized:false,paymentExecutionEnabled:false});
}
