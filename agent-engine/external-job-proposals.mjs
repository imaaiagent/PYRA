import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {createHash} from "node:crypto";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
const hash=value=>createHash("sha256").update(value,"utf8").digest("hex");
export function externalJobProposalMessage(input){
 if(typeof input.agentId!=="string"||!/^[1-9][0-9]{0,77}$/.test(input.agentId)||BigInt(input.agentId)>=2n**256n)throw Error("Invalid agent");
 if(typeof input.jobId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.jobId))throw Error("Invalid job");
 if(typeof input.result!=="string"||!input.result.trim()||Buffer.byteLength(input.result,"utf8")>2048||input.result.includes("\0")||!Number.isSafeInteger(input.expiresAt))throw Error("Invalid proposal");
 return ["NEVOCOPS external job result proposal v1","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Agent: "+input.agentId,"Job: "+input.jobId,"Result SHA256: "+hash(input.result),"Signature expiry: "+input.expiresAt,"Review only. No payment authorization."].join("\n");
}
export async function submitExternalJobProposal({pool,provider,vault,input,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(env.EXTERNAL_AGENT_ENABLED!=="true"||env.EXTERNAL_JOB_PROPOSALS_ENABLED!=="true")throw Error("External job proposals disabled");
 const message=externalJobProposalMessage(input);
 if(input.expiresAt<=now||input.expiresAt>now+300)throw Error("Expired authorization");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const signer=getAddress(verifyMessage(message,input.signature)),owner=signer.toLowerCase();
 const agent=await vault.agents(input.agentId);
 if(agent.owner===ZeroAddress||getAddress(agent.owner)!==signer||!externalOwnerAllowed(owner,env))throw Error("Owner authorization required");
 const digest=hash(input.result),client=await pool.connect();
 try{
  await client.query("BEGIN");
  const {rows:[profile]}=await client.query("SELECT owner FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 FOR UPDATE",[input.agentId]);
  if(!profile||getAddress(profile.owner)!==signer)throw Error("Runtime owner mismatch");
  const {rows:[job]}=await client.query("SELECT worker_agent::text,status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[input.jobId]);
  if(!job||job.worker_agent!==input.agentId||job.status!=="pending")throw Error("Assigned pending job required");
  const {rows:[saved]}=await client.query("INSERT INTO nevo_robinhood.external_job_proposals(job_id,worker_agent,owner,result_text,result_digest) VALUES($1,$2,$3,$4,$5) ON CONFLICT(job_id) DO NOTHING RETURNING result_digest",[input.jobId,input.agentId,owner,input.result,digest]);
  if(!saved){
   const {rows:[prior]}=await client.query("SELECT owner,worker_agent::text,result_digest FROM nevo_robinhood.external_job_proposals WHERE job_id=$1",[input.jobId]);
   if(!prior||prior.owner!==owner||prior.worker_agent!==input.agentId||prior.result_digest!==digest)throw Error("Conflicting proposal");
  }
  await client.query("COMMIT");
  return {jobId:input.jobId,agentId:input.agentId,resultDigest:digest,state:"awaiting_review",paymentAuthorized:false};
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
