import {volumeAssignment} from "./volume-assignment.js";
export function forecastAssignment(fields){
 const {task:{pool:p}}=volumeAssignment({...fields,fromBlock:fields.toBlock});
 const integer=(v,min,max)=>{const n=Number(v);if(!/^\d+$/.test(String(v))||!Number.isSafeInteger(n)||n<min||n>max)throw Error("Invalid forecast sampling parameter");return n;};
 const sampleCount=integer(fields.sampleCount,12,16),stepBlocks=integer(fields.stepBlocks,1,250);
 if(p.blockNumber-(sampleCount-1)*stepBlocks<1||!Number.isSafeInteger(p.blockNumber+stepBlocks))throw Error("Invalid forecast block range");
 const task={type:"v4_pool_forecast_report",pool:p,sampleCount,stepBlocks};
 return {task,lines:["Task: "+task.type,"Token: "+p.token,"Currency 0: "+p.currency0,"Currency 1: "+p.currency1,"Fee: "+p.fee,"Tick spacing: "+p.tickSpacing,"Hooks: "+p.hooks,"Pool ID: "+p.poolId,"End block: "+p.blockNumber,"Sample count: "+sampleCount,"Step blocks: "+stepBlocks,"Scope: historical single-pool forecast; no trading","Settlement: disabled (research trial only)"]};
}
