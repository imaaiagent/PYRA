import {getAddress,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {isNativeQueueEnabled} from "./capability-registry.mjs";
import {SECURITY_TASK,normalizeSecurityTask} from "./contract-security-report.mjs";
export function assertSecurityParticipants(payer,worker,env){
 if(!isNativeQueueEnabled(SECURITY_TASK,env)||!payer||!worker||getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||!externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env))throw Error("Security research pilot access required");
}
export function securityTaskLines(task){
 const t=normalizeSecurityTask(task);
 return ["Task: "+SECURITY_TASK,"Contract: "+t.contract,"Block: "+t.blockNumber,"Settlement: disabled (research trial only)"];
}
