import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {normalizeWalletBalanceTask,verifyWalletBalanceReport,WALLET_BALANCE_TASK} from "./wallet-balance-report.mjs";
export const walletReportPilotEnabled=env=>env.WALLET_REPORT_PILOT_ENABLED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot";
export const walletReportPaymentEnabled=(env,jobId=env.WALLET_REPORT_PAYMENT_JOB_ID)=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(env.WALLET_REPORT_PAYMENT_JOB_ID||"")&&jobId===env.WALLET_REPORT_PAYMENT_JOB_ID&&/^[1-9][0-9]{0,77}$/.test(env.WALLET_REPORT_MAX_GAS_WEI||"")&&walletReportPilotEnabled(env)&&env.WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED==="true"&&env.SETTLEMENT_EXECUTION_ENABLED==="true"&&env.SETTLEMENT_POLICY_ENABLED==="true"&&env.SETTLEMENT_PAUSED!=="true";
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
 if(!walletReportPaymentEnabled(env,job.id))throw Error("Wallet report settlement unavailable");
 const [payer,worker]=await Promise.all([vault.agents(job.payer_agent),vault.agents(job.worker_agent)]);
 assertPilotParticipants(payer,worker,env);
 if(requirePayment&&(!signature||getAddress(verifyMessage(walletReportApprovalMessage(job),signature))!==getAddress(payer.owner)))throw Error("Invalid wallet report approval");
 await verifyWalletBalanceReport(job.task,job.result,provider);
 return {payer,worker};
}
export function walletReportApprovalMessage(job){
 return ["NEVOCOPS wallet report payment approval v1","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Job: "+job.id,"Payer: "+job.payer_agent,"Worker: "+job.worker_agent,"Reward wei: "+job.reward_wei,...walletReportTaskLines(job.task),"Result digest: "+job.result.digest].join("\n");
}

export async function validateWalletReportGas({provider,operator,tx,env=process.env}){
 const price=tx.maxFeePerGas??tx.gasPrice;
 if(typeof price!=="bigint"||price<=0n||typeof tx.gasLimit!=="bigint"||tx.gasLimit<=0n)throw Error("Invalid signed gas cost");
 const cost=price*tx.gasLimit;
 if(cost>BigInt(env.WALLET_REPORT_MAX_GAS_WEI)||cost>await provider.getBalance(operator))throw Error("Wallet report gas exceeds operator budget");
}
