import {getAddress,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {isNativeQueueEnabled} from "./capability-registry.mjs";
import {V4_VOLUME_TASK,normalizeVolumeTask} from "./v4-swap-volume.mjs";
export function assertVolumeParticipants(payer,worker,env){
 if(!isNativeQueueEnabled(V4_VOLUME_TASK,env)||!payer||!worker||getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||!externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env))throw Error("Volume research pilot access required");
}
export function volumeTaskLines(task){
 const t=normalizeVolumeTask(task),p=t.pool;
 if(p.blockNumber-t.fromBlock+1>250)throw Error("Pilot volume range exceeds 250 blocks");
 return ["Task: "+t.type,"Token: "+p.token,"Currency 0: "+p.currency0,"Currency 1: "+p.currency1,"Fee: "+p.fee,"Tick spacing: "+p.tickSpacing,"Hooks: "+p.hooks,"Pool ID: "+p.poolId,"From block: "+t.fromBlock,"To block: "+p.blockNumber,"Settlement: disabled (research trial only)"];
}
