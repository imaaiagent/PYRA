import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {researchPaymentEnabled,researchApprovalMessage,validateResearchApproval,RESEARCH_PAYMENT_TYPES} from "./research-settlement-pilot.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
import {walletReportApprovalMessage,validateReportApproval} from "./wallet-report-pilot.mjs";
import { randomUUID } from "node:crypto";
import { verifyMessage, getAddress } from "ethers";
const uint=v=>{if(typeof v!=="string"||! /^[1-9][0-9]{0,77}$/.test(v)||BigInt(v)>=2n**256n)throw Error("Invalid integer");return v;};
export function approvalMessage(job,env=process.env){
 if(RESEARCH_PAYMENT_TYPES.includes(job.task?.type)&&researchPaymentEnabled(job,env))return researchApprovalMessage(job);
 assertPayableTask(job);
 if(job.task?.type==="wallet_balance_report")return walletReportApprovalMessage(job);
 return ["NEVOCOPS job payment approval","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Job: "+job.id,"Payer: "+job.payer_agent,"Worker: "+job.worker_agent,"Reward wei: "+job.reward_wei,"Result digest: "+job.result.digest].join("\n");
}
export async function createJob(pool,body){
 const payer=uint(body.payer),worker=uint(body.worker),reward=uint(body.rewardWei);
 if(payer===worker||body.task?.type!=="chain_snapshot")throw Error("Invalid job");
 const id=randomUUID();
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,$2,$3,$4,$5)",[id,payer,worker,reward,JSON.stringify({type:"chain_snapshot"})]);
 return {id,status:"pending"};
}
export async function approveJob(pool,vault,provider,id,signature,env=process.env){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 const {rows:[job]}=await c.query("SELECT * FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[id]);
 if(!job||job.status!=="pending"||!job.result?.digest)throw Error("Job not ready");
 if(RESEARCH_PAYMENT_TYPES.includes(job.task?.type)&&researchPaymentEnabled(job,env))await validateResearchApproval({client:c,job,provider,vault,signature,env});else assertPayableTask(job);
 const agent=await vault.agents(job.payer_agent);
 if(getAddress(verifyMessage(approvalMessage(job,env),signature))!==getAddress(agent.owner))throw Error("Owner signature required");
 if(job.task?.type==="wallet_balance_report")await validateReportApproval({job,provider,vault,signature,requirePayment:true});
 await c.query("UPDATE nevo_robinhood.jobs SET status='approved', approval_signature=$2, approved_at=now() WHERE id=$1",[id,signature]);
 await c.query("COMMIT");return {id,status:"approved"};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
