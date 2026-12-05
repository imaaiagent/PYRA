import {getAddress,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {isNativeQueueEnabled} from "./capability-registry.mjs";
import {INTELLIGENCE_TASK,normalizeIntelligenceTask} from "./market-intelligence-report.mjs";
export function assertIntelligenceParticipants(payer,worker,env){
 if(!isNativeQueueEnabled(INTELLIGENCE_TASK,env)||!payer||!worker||getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||!externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env))throw Error("Intelligence research pilot access required");
}
export function intelligenceTaskLines(task){
 const t=normalizeIntelligenceTask(task);
 if(t.holderAddresses.length>8)throw Error("Intelligence pilot allows at most eight addresses");
 return ["Task: "+t.type,"Token contract: "+t.token,"Block: "+t.blockNumber,"Sample addresses: "+t.holderAddresses.join(","),"Scope: bounded V4 launch research; optional explicit holder sample","Settlement: disabled (research trial only)"];
}
