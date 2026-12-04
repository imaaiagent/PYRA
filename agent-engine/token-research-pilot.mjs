import {getAddress,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {TOKEN_RESEARCH_TASK,normalizeTokenSupplyTask} from "./token-supply-report.mjs";
export const tokenResearchPilotEnabled=env=>env.TOKEN_RESEARCH_PILOT_ENABLED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot";
export function assertTokenResearchParticipants(payer,worker,env){
 if(!tokenResearchPilotEnabled(env)||!payer||!worker||getAddress(payer.owner)===ZeroAddress||getAddress(worker.owner)===ZeroAddress||!externalOwnerAllowed(payer.owner,env)||!externalOwnerAllowed(worker.owner,env))throw Error("Token research pilot access required");
}
export function tokenResearchTaskLines(task){
 const t=normalizeTokenSupplyTask(task);
 return ["Task: "+TOKEN_RESEARCH_TASK,"Token contract: "+t.token,"Block: "+t.blockNumber,"Settlement: disabled (research trial only)"];
}
export function assertPayableTask(job){
 if(job?.task?.type==="abi_codec_development")throw Error("Development settlement disabled");
 if(job?.task?.type==="v4_trading_analysis_report")throw Error("Trading analysis settlement disabled");
 if(job?.task?.type==="v4_pool_forecast_report")throw Error("Forecast settlement disabled");
 if(job?.task?.type==="market_intelligence_report")throw Error("Intelligence settlement disabled");
 if(job?.task?.type==="contract_security_report")throw Error("Security research settlement disabled");
 if(job?.task?.type==="token_holder_sample_report")throw Error("Holder research settlement disabled");
 if(job?.task?.type===TOKEN_RESEARCH_TASK)throw Error("Token research settlement disabled");
 if(["v2_pool_report","v4_pool_report","v4_token_launch_report","v4_swap_volume_report","v4_daily_volume_report"].includes(job?.task?.type))throw Error("Pool research settlement disabled");
}
