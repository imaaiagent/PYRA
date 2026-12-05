import {getAddress,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {isNativeQueueEnabled} from "./capability-registry.mjs";
import {HOLDER_SAMPLE_TASK,normalizeHolderTask} from "./token-holder-sample.mjs";
export function assertHolderParticipants(payer,worker,env){
 if(!isNativeQueueEnabled(HOLDER_SAMPLE_TASK,env)||!payer||!worker||getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||!externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env))throw Error("Holder research pilot access required");
}
export function holderTaskLines(task){
 const t=normalizeHolderTask(task);
 if(t.addresses.length>8)throw Error("Holder pilot allows at most eight addresses");
 return ["Task: "+t.type,"Token contract: "+t.token,"Block: "+t.blockNumber,"Sample addresses: "+t.addresses.join(","),"Scope: explicit address sample; not global holder distribution","Settlement: disabled (research trial only)"];
}
