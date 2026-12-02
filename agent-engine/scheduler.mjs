import {rankOpportunities} from "./intelligence.mjs";
export const profiles=Object.freeze({observer:{label:"Chain Observer",taskType:"chain_snapshot",minProfitWei:"0"},analyst:{label:"Chain Analyst",taskType:"chain_snapshot",minProfitWei:"10000000000000"}});
export function scheduledInput(config){
 const profile=profiles[config.profile];
 if(!profile)throw Error("Unknown profile");
 return {opportunities:[{payer:config.payer,worker:config.worker,taskType:profile.taskType,rewardWei:config.rewardWei,costWei:config.costWei,minProfitWei:profile.minProfitWei}]};
}
export async function scheduleOnce({pool,provider,vault,operator,config,now=Date.now()}){
 const input=scheduledInput(config),slot=Math.floor(now/300000);
 const report=await rankOpportunities({provider,vault,operator,input});
 const {rowCount}=await pool.query("INSERT INTO nevo_engine.decision_history(slot,profile,payer_agent,worker_agent,report) VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT DO NOTHING",[slot,config.profile,config.payer,config.worker,JSON.stringify(report)]);
 return {recorded:rowCount===1,report};
}
