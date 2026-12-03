import {createHash} from "node:crypto";
const hash=s=>createHash("sha256").update(s,"utf8").digest("hex");
// Evidence review only. Never updates job results, approval or payment state.
export async function verifyExternalSnapshot({provider,proposal,job,minConfirmations=12}){
 if(!Number.isSafeInteger(minConfirmations)||minConfirmations<1||minConfirmations>1000)throw Error("Invalid confirmation policy");
 if(!proposal||!job||proposal.job_id!==job.id||String(proposal.worker_agent)!==String(job.worker_agent)||job.task?.type!=="chain_snapshot"||job.status!=="pending")throw Error("Ineligible proposal");
 if(typeof proposal.result_text!=="string"||Buffer.byteLength(proposal.result_text)>2048||hash(proposal.result_text)!==proposal.result_digest)throw Error("Proposal digest mismatch");
 let result;try{result=JSON.parse(proposal.result_text);}catch{throw Error("Invalid snapshot JSON");}
 if(!result||Object.keys(result).sort().join(",")!=="blockHash,blockNumber,chainId,timestamp,type"||result.type!=="chain_snapshot"||result.chainId!==99901||!Number.isSafeInteger(result.blockNumber)||result.blockNumber<1||!Number.isSafeInteger(result.timestamp)||result.timestamp<1||typeof result.blockHash!=="string"||!/^0x[0-9a-fA-F]{64}$/.test(result.blockHash))throw Error("Invalid snapshot fields");
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const latest=await provider.getBlock("latest");
 if(!latest||!Number.isSafeInteger(latest.number)||latest.number-result.blockNumber+1<minConfirmations)throw Error("Insufficient confirmations");
 const block=await provider.getBlock(result.blockNumber);
 if(!block||block.number!==result.blockNumber||block.hash?.toLowerCase()!==result.blockHash.toLowerCase()||block.timestamp!==result.timestamp)throw Error("Canonical block mismatch");
 const created=Math.ceil(new Date(job.created_at).getTime()/1000),submitted=Math.floor(new Date(proposal.created_at).getTime()/1000);
 if(!Number.isFinite(created)||!Number.isFinite(submitted)||result.timestamp<created||result.timestamp>submitted)throw Error("Snapshot outside job window");
 return {jobId:job.id,agentId:String(job.worker_agent),resultDigest:proposal.result_digest,state:"evidence_verified",blockNumber:block.number,blockHash:block.hash,confirmations:latest.number-block.number+1,paymentAuthorized:false};
}
