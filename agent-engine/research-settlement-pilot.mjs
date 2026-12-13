import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {verifyRegisteredTask,isNativeQueueEnabled} from "./capability-registry.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
export const RESEARCH_PAYMENT_TYPES=Object.freeze(["token_supply_report","contract_security_report","v4_token_launch_report","v4_swap_volume_report","token_holder_sample_report","market_intelligence_report","v4_pool_forecast_report","v4_trading_analysis_report","abi_codec_development"]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const uint=/^[1-9][0-9]{0,77}$/;
export function researchPaymentEnabled(job,env=process.env){
 return RESEARCH_PAYMENT_TYPES.includes(job?.task?.type)&&env.RESEARCH_MANUAL_SETTLEMENT_ENABLED==="true"&&env.SETTLEMENT_EXECUTION_ENABLED==="true"&&env.SETTLEMENT_POLICY_ENABLED==="true"&&env.SETTLEMENT_PAUSED!=="true"&&uuid.test(env.RESEARCH_PAYMENT_JOB_ID||"")&&job.id===env.RESEARCH_PAYMENT_JOB_ID&&uint.test(env.RESEARCH_MAX_REWARD_WEI||"")&&uint.test(env.RESEARCH_MAX_GAS_WEI||"")&&uint.test(String(job.reward_wei??""))&&BigInt(job.reward_wei)<=BigInt(env.RESEARCH_MAX_REWARD_WEI)&&isNativeQueueEnabled(job.task.type,env);
}
export function researchApprovalMessage(job){
 if(!RESEARCH_PAYMENT_TYPES.includes(job?.task?.type)||!uuid.test(job.id)||!uint.test(String(job.payer_agent))||!uint.test(String(job.worker_agent))||String(job.payer_agent)===String(job.worker_agent)||!uint.test(String(job.reward_wei))||! /^[0-9a-f]{64}$/.test(job.result?.digest??""))throw Error("Invalid research approval");
 return ["NEVOCOPS research payment approval v1","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Job: "+job.id,"Payer: "+job.payer_agent,"Worker: "+job.worker_agent,"Reward wei: "+job.reward_wei,"Task: "+job.task.type,"Result digest: "+job.result.digest].join("\n");
}
export async function validateResearchApproval({client,job,provider,vault,signature,env=process.env}){
 if(!researchPaymentEnabled(job,env))throw Error("Research settlement unavailable");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const [payer,worker]=await Promise.all([vault.agents(job.payer_agent),vault.agents(job.worker_agent)]);
 if(getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||getAddress(payer.owner)===getAddress(worker.owner)||!externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env)||getAddress(payer.operator)===ZeroAddress||getAddress(payer.operator)===getAddress(payer.owner))throw Error("Research pilot participants required");
 if(!signature||getAddress(verifyMessage(researchApprovalMessage(job),signature))!==getAddress(payer.owner))throw Error("Invalid research approval");
 if(BigInt(job.reward_wei)>BigInt(payer.balance)||BigInt(job.reward_wei)>BigInt(payer.maxPayment))throw Error("Research reward exceeds budget");
 const {rows:[stored]}=await client.query("SELECT ne.*, EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals WHERE job_id=$1) AS external FROM nevo_robinhood.native_job_evidence ne WHERE ne.job_id=$1 FOR UPDATE",[job.id]);
 if(!stored||stored.external!==false||stored.task_type!==job.task.type||stored.result_digest!==job.result.digest||stored.evidence?.state!=="evidence_verified"||stored.evidence?.taskType!==job.task.type||stored.evidence?.resultDigest!==job.result.digest||stored.evidence?.paymentAuthorized!==false||job.result.paymentAuthorized!==false)throw Error("Verified native evidence required");
 const evidence=await verifyRegisteredTask(job.task,job.result,provider);
 if(evidence.state!=="evidence_verified"||evidence.taskType!==job.task.type||evidence.resultDigest!==job.result.digest||evidence.paymentAuthorized!==false)throw Error("Research evidence mismatch");
 if(job.task.type!=="abi_codec_development"){
  const anchor=job.task.pool?.blockNumber??job.task.blockNumber;
  const head=await provider.getBlockNumber();
  if(!Number.isSafeInteger(anchor)||!Number.isSafeInteger(head)||head-anchor+1<12)throw Error("Insufficient research confirmations");
 }
 return {payer,worker,evidence};
}
export async function validateResearchGas({provider,operator,tx,env=process.env}){
 const price=tx.maxFeePerGas??tx.gasPrice;
 if(typeof price!=="bigint"||price<=0n||typeof tx.gasLimit!=="bigint"||tx.gasLimit<=0n||!uint.test(env.RESEARCH_MAX_GAS_WEI||""))throw Error("Invalid research gas");
 const cost=price*tx.gasLimit;
 if(cost>BigInt(env.RESEARCH_MAX_GAS_WEI)||cost>await provider.getBalance(operator))throw Error("Research gas exceeds budget");
}
