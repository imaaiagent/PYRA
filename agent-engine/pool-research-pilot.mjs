import {getAddress,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {isNativeQueueEnabled,normalizeCapabilityTask} from "./capability-registry.mjs";
import {V4_TOKEN_TASK} from "./v4-token-resolver.mjs";
export function assertPoolResearchParticipants(payer,worker,env){
 if(!isNativeQueueEnabled(V4_TOKEN_TASK,env)||!payer||!worker||getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||!externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env))throw Error("Pool research pilot access required");
}
export function poolResearchTaskLines(task){
 const t=normalizeCapabilityTask(task);
 if(t.type!==V4_TOKEN_TASK)throw Error("Invalid pool research task");
 return ["Task: "+V4_TOKEN_TASK,"Token contract: "+t.token,"Block: "+t.blockNumber,"Scope: bounded V4 launch window; not all pools","Settlement: disabled (research trial only)"];
}
