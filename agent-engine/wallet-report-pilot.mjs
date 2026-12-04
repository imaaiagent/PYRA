import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {normalizeWalletBalanceTask,verifyWalletBalanceReport,WALLET_BALANCE_TASK} from "./wallet-balance-report.mjs";
export const walletReportPilotEnabled=env=>env.WALLET_REPORT_PILOT_ENABLED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot";
export const walletReportPaymentEnabled=env=>walletReportPilotEnabled(env)&&env.WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED==="true"&&env.SETTLEMENT_EXECUTION_ENABLED==="true"&&env.SETTLEMENT_POLICY_ENABLED==="true"&&env.SETTLEMENT_PAUSED!=="true";
export function walletReportTaskLines(task){
 const t=normalizeWalletBalanceTask(task);
 return ["Task: "+WALLET_BALANCE_TASK,"Wallet: "+t.address,"From block: "+t.fromBlock,"To block: "+t.toBlock];
}
export function assertPilotParticipants(payer,worker,env){
 if(!walletReportPilotEnabled(env)||!payer||!worker||getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||
 !externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env))throw Error("Wallet report pilot access required");
}
export async function validateReportApproval({job,provider,vault,signature,env=process.env,requirePayment=false}){
 if(job.task?.type!==WALLET_BALANCE_TASK)return null;
 if(!walletReportPaymentEnabled(env))throw Error("Wallet report settlement unavailable");
 const [payer,worker]=await Promise.all([vault.agents(job.payer_agent),vault.agents(job.worker_agent)]);
 assertPilotParticipants(payer,worker,env);
 if(requirePayment&&(!signature||getAddress(verifyMessage(walletReportApprovalMessage(job),signature))!==getAddress(payer.owner)))throw Error("Invalid wallet report approval");
 await verifyWalletBalanceReport(job.task,job.result,provider);
 return {payer,worker};
}
export function walletReportApprovalMessage(job){
 return ["NEVOCOPS wallet report payment approval v1","Chain: 99901","Vault: 0xD22c2F4A5cc681397A37aA29Fb8Ad0Ce23B661dD","Job: "+job.id,"Payer: "+job.payer_agent,"Worker: "+job.worker_agent,"Reward wei: "+job.reward_wei,...walletReportTaskLines(job.task),"Result digest: "+job.result.digest].join("\n");
}
