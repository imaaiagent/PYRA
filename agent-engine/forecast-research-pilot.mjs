import {getAddress,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {isNativeQueueEnabled} from "./capability-registry.mjs";
import {FORECAST_TASK,normalizeForecastTask} from "./v4-forecast-report.mjs";
export function assertForecastParticipants(payer,worker,env){
 if(!isNativeQueueEnabled(FORECAST_TASK,env)||!payer||!worker||getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||!externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env))throw Error("Forecast research pilot access required");
}
export function forecastTaskLines(task){
 const t=normalizeForecastTask(task),p=t.pool;
 if(t.sampleCount>16||t.stepBlocks>250)throw Error("Forecast pilot allows at most sixteen samples and 250 blocks per step");
 return ["Task: "+t.type,"Token: "+p.token,"Currency 0: "+p.currency0,"Currency 1: "+p.currency1,"Fee: "+p.fee,"Tick spacing: "+p.tickSpacing,"Hooks: "+p.hooks,"Pool ID: "+p.poolId,"End block: "+p.blockNumber,"Sample count: "+t.sampleCount,"Step blocks: "+t.stepBlocks,"Scope: historical single-pool forecast; no trading","Settlement: disabled (research trial only)"];
}
