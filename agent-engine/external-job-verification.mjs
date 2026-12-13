import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {createHash} from "node:crypto";
const hash=s=>createHash("sha256").update(s,"utf8").digest("hex");
// Evidence review only. Never updates job results, approval or payment state.
export async function verifyExternalSnapshot({provider,proposal,job,minConfirmations=12}){
 if(!Number.isSafeInteger(minConfirmations)||minConfirmations<1||minConfirmations>1000)throw Error("Invalid confirmation policy");
 if(!proposal||!job||proposal.job_id!==job.id||String(proposal.worker_agent)!==String(job.worker_agent)||job.task?.type!=="chain_snapshot"||job.status!=="pending")throw Error("Ineligible proposal");
 if(typeof proposal.result_text!=="string"||Buffer.byteLength(proposal.result_text)>2048||hash(proposal.result_text)!==proposal.result_digest)throw Error("Proposal digest mismatch");
 let result;try{result=JSON.parse(proposal.result_text);}catch{throw Error("Invalid snapshot JSON");}
 if(!result||Object.keys(result).sort().join(",")!=="blockHash,blockNumber,chainId,timestamp,type"||result.type!=="chain_snapshot"||result.chainId!==4663||!Number.isSafeInteger(result.blockNumber)||result.blockNumber<1||!Number.isSafeInteger(result.timestamp)||result.timestamp<1||typeof result.blockHash!=="string"||!/^0x[0-9a-fA-F]{64}$/.test(result.blockHash))throw Error("Invalid snapshot fields");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const latest=await provider.getBlock("latest");
 if(!latest||!Number.isSafeInteger(latest.number)||latest.number-result.blockNumber+1<minConfirmations)throw Error("Insufficient confirmations");
 const block=await provider.getBlock(result.blockNumber);
 if(!block||block.number!==result.blockNumber||block.hash?.toLowerCase()!==result.blockHash.toLowerCase()||block.timestamp!==result.timestamp)throw Error("Canonical block mismatch");
 const created=Math.ceil(new Date(job.created_at).getTime()/1000),submitted=Math.floor(new Date(proposal.created_at).getTime()/1000);
 if(!Number.isFinite(created)||!Number.isFinite(submitted)||result.timestamp<created||result.timestamp>submitted)throw Error("Snapshot outside job window");
 return {jobId:job.id,agentId:String(job.worker_agent),resultDigest:proposal.result_digest,state:"evidence_verified",blockNumber:block.number,blockHash:block.hash,confirmations:latest.number-block.number+1,paymentAuthorized:false};
}

export function externalVerificationMessage(input){
 if(typeof input.agentId!=="string"||!/^[1-9][0-9]{0,77}$/.test(input.agentId)||BigInt(input.agentId)>=2n**256n||typeof input.jobId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.jobId)||!Number.isSafeInteger(input.expiresAt))throw Error("Invalid verification request");
 return ["NEVOCOPS external job evidence review v1","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Agent: "+input.agentId,"Job: "+input.jobId,"Signature expiry: "+input.expiresAt,"Read only. No payment authorization."].join("\n");
}
export async function reviewExternalJob({pool,provider,vault,input,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(env.EXTERNAL_AGENT_ENABLED!=="true"||env.EXTERNAL_JOB_PROPOSALS_ENABLED!=="true")throw Error("Review unavailable");
 const message=externalVerificationMessage(input);
 if(input.expiresAt<=now||input.expiresAt>now+300)throw Error("Expired authorization");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const owner=getAddress(verifyMessage(message,input.signature));
 const agent=await vault.agents(input.agentId);
 if(agent.owner===ZeroAddress||getAddress(agent.owner)!==owner||!externalOwnerAllowed(owner,env))throw Error("Owner authorization required");
 const {rows:[row]}=await pool.query("SELECT p.job_id,p.worker_agent::text,p.owner,p.result_text,p.result_digest,p.created_at AS proposal_created,j.id,j.status,j.task,j.created_at AS job_created FROM nevo_robinhood.external_job_proposals p JOIN nevo_robinhood.jobs j ON j.id=p.job_id JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=p.worker_agent WHERE p.job_id=$1 AND p.worker_agent=$2 AND j.worker_agent=p.worker_agent AND p.owner=$3 AND lower(r.owner)=$3",[input.jobId,input.agentId,owner.toLowerCase()]);
 if(!row)throw Error("Assigned proposal unavailable");
 return verifyExternalSnapshot({provider,proposal:{...row,created_at:row.proposal_created},job:{...row,created_at:row.job_created}});
}
