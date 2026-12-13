import {getAddress,ZeroAddress} from "ethers";
import {verifyRegisteredTask,assertCapabilitySettlement} from "./capability-registry.mjs";
import {verifyExternalSnapshot} from "./external-job-verification.mjs";
import {isDeepStrictEqual} from "node:util";
// External digests bind the exact submitted JSON text, not PostgreSQL's
// JSONB serialization order. Check the actual persisted payload as well.
export function assertExternalResultBinding(job,proposal){
 const out=job?.result;
 if(!proposal||out?.paymentAuthorized!==false||out.digest!==proposal.result_digest||typeof proposal.result_text!=="string")throw Error("External result binding mismatch");
 let expected;try{expected=JSON.parse(proposal.result_text);}catch{throw Error("External result binding mismatch");}
 if(!isDeepStrictEqual(out.result,expected))throw Error("External result binding mismatch");
}
export async function recheckPayableEvidence({client,provider,job}){
 assertCapabilitySettlement(job?.task);
 if(job.task.type!=="chain_snapshot")throw Error("Snapshot evidence required");
 const {rows:[proposal]}=await client.query("SELECT * FROM nevo_robinhood.external_job_proposals WHERE job_id=$1 FOR UPDATE",[job.id]);
 if(proposal){
  assertExternalResultBinding(job,proposal);
  return verifyExternalSnapshot({provider,proposal,job:{...job,status:"pending"}});
 }
 const evidence=await verifyRegisteredTask(job.task,job.result,provider);
 if(evidence.state!=="evidence_verified"||evidence.resultDigest!==job.result.digest||evidence.paymentAuthorized!==false)throw Error("Settlement evidence mismatch");
 const latest=await provider.getBlock("latest");
 if(!Number.isSafeInteger(latest?.number)||latest.number-job.result.result.blockNumber+1<12)throw Error("Insufficient settlement confirmations");
 return evidence;
}
export function assertCurrentPaymentOperator(agent,operator){
 if(!agent||getAddress(agent.owner)===ZeroAddress||getAddress(agent.operator)===ZeroAddress||getAddress(agent.operator)!==getAddress(operator)||getAddress(agent.owner)===getAddress(operator))throw Error("Current payment operator required");
}
