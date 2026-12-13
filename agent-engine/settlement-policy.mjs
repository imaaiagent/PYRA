import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {getAddress,verifyMessage} from "ethers";
const VAULT=robinhoodVaultAddress();
const uint=(v,zero=false)=>{if(typeof v!=="string"||! /^(0|[1-9][0-9]{0,77})$/.test(v)||BigInt(v)>=2n**256n||(!zero&&v==="0"))throw Error("Invalid settlement amount");return BigInt(v);};
export function settlementPolicyMessage(p){
 const agent=uint(p.agentId),max=uint(p.maxPaymentWei,true),daily=uint(p.dailyBudgetWei,true),total=uint(p.totalBudgetWei,true),gas=uint(p.maxGasWei,true);
 if(typeof p.enabled!=="boolean"||!Number.isSafeInteger(p.validUntil)||!Number.isSafeInteger(p.nonce)||p.nonce<1||p.validUntil<1||daily<max||total<daily||(p.enabled&&(max===0n||gas===0n)))throw Error("Invalid settlement policy");
 return ["NEVOCOPS autonomous settlement consent v1","Chain: 4663","Vault: "+VAULT,"Payer agent: "+agent,"Operator: "+getAddress(p.operator),"Enabled: "+p.enabled,"Maximum payment wei: "+max,"Daily budget wei: "+daily,"Total budget wei: "+total,"Maximum gas wei: "+gas,"Valid until: "+p.validUntil,"Nonce: "+p.nonce,"Only verified chain snapshot marketplace jobs created after consent. No withdrawals or arbitrary transfers."].join("\n");
}
export function validateSettlementCandidate({policy,signature,agent,job,evidence,proposal,usage,gasWei,now,authorizedAt,paused=false}){
 if(paused||!policy.enabled||policy.validUntil<=now||!Number.isSafeInteger(now)||!Number.isFinite(authorizedAt))throw Error("Settlement disabled or expired");
 if(getAddress(verifyMessage(settlementPolicyMessage(policy),signature))!==getAddress(agent.owner)||getAddress(policy.operator)!==getAddress(agent.operator)||getAddress(agent.owner)===getAddress(agent.operator))throw Error("Invalid payer consent");
 if(String(job.payer_agent)!==policy.agentId||String(job.worker_agent)===policy.agentId||job.status!=="pending"||job.task?.type!=="chain_snapshot"||!job.marketplaceMatched||new Date(job.created_at).getTime()<authorizedAt||!Number.isFinite(new Date(job.created_at).getTime()))throw Error("Ineligible job");
 if(!proposal||proposal.job_id!==job.id||String(proposal.worker_agent)!==String(job.worker_agent)||!evidence||evidence.jobId!==job.id||evidence.agentId!==String(job.worker_agent)||evidence.state!=="evidence_verified"||evidence.paymentAuthorized!==false||evidence.resultDigest!==proposal.result_digest||job.result?.digest!==proposal.result_digest||!Number.isSafeInteger(evidence.confirmations)||evidence.confirmations<12)throw Error("Verified evidence required");
 const reward=uint(String(job.reward_wei)),gas=uint(gasWei),daily=uint(usage.dailyWei,true),total=uint(usage.totalWei,true);
 if(reward>uint(policy.maxPaymentWei)||daily+reward>uint(policy.dailyBudgetWei)||total+reward>uint(policy.totalBudgetWei)||gas>uint(policy.maxGasWei)||reward>BigInt(agent.balance)||reward>BigInt(agent.maxPayment))throw Error("Settlement budget exceeded");
 return {jobId:job.id,rewardWei:String(reward),eligible:true,paymentAuthorized:false,mode:"preview"};
}
