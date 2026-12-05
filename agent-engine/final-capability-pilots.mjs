import {getAddress,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {isNativeQueueEnabled} from "./capability-registry.mjs";
import {TRADING_ANALYSIS_TASK,normalizeTradingAnalysisTask} from "./v4-trading-analysis.mjs";
import {DEVELOPMENT_TASK,normalizeDevelopmentTask} from "./abi-codec-development.mjs";
import {forecastTaskLines} from "./forecast-research-pilot.mjs";
export function finalPilotTaskLines(task){
 if(task.type===TRADING_ANALYSIS_TASK){
  const t=normalizeTradingAnalysisTask(task);
  if(t.pool.blockNumber-t.fromBlock+1>250)throw Error("Trading pilot allows at most 250 volume blocks");
  const lines=forecastTaskLines({type:"v4_pool_forecast_report",pool:t.pool,sampleCount:t.sampleCount,stepBlocks:t.stepBlocks});
  return ["Task: "+t.type,...lines.slice(1,-2),"Volume from block: "+t.fromBlock,"Scope: historical single-pool analysis; no trading","Settlement: disabled (research trial only)"];
 }
 if(task.type===DEVELOPMENT_TASK){
  const t=normalizeDevelopmentTask(task);
  if(t.functions.length>4||t.functions.some(f=>f.inputs.length>4||f.outputs.length>4))throw Error("Development pilot allows four functions and four inputs or outputs per function");
  return ["Task: "+t.type,"Functions: "+JSON.stringify(t.functions),"Scope: deterministic ABI codec only; no arbitrary code or repository access","Settlement: disabled (research trial only)"];
 }
 throw Error("Invalid pilot task");
}
export function assertFinalPilotParticipants(task,payer,worker,env){
 finalPilotTaskLines(task);
 if(!isNativeQueueEnabled(task.type,env)||!payer||!worker||getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||!externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env))throw Error("Research pilot access required");
}
