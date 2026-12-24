import {jobUuid} from "./job-lifecycle.js";
export const monitorStates=["queued","running","verified","failed"];
export const observationWindowMs=10*60*1000;
export const timestamp=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
export function observationStatus(runtime,now=Date.now()){
 if(!runtime)return {label:"Not configured",note:"Save an agent profile in Settings to configure the runtime."};
 if(runtime.config?.enabled===false)return {label:"Paused by owner",note:"Runtime observation is disabled in the saved profile."};
 if(runtime.config?.enabled!==true)return {label:"Unavailable",note:"Runtime configuration could not be confirmed."};
 const r=runtime.report,at=timestamp(runtime.observed_at);
 if(!r)return {label:"Awaiting observation",note:"No observation has been recorded for the current configuration."};
 if(at===null||at>now||r.paymentAuthorized!==false||!["observing","paused"].includes(r.state))return {label:"Observation unavailable",note:"The recorded observation could not be validated."};
 if(now-at>observationWindowMs)return {label:"Observation stale",note:"The last record is over 10 minutes old. This does not establish worker health."};
 return r.state==="paused"?{label:"Blocked at last observation",note:"Review the recorded blocking reasons."}:{label:"Observed",note:"The last observation is advisory, not proof of continuous worker execution."};
}
export function validatedRequests(data,agentId,owner,source){
 if(!["assignments","research"].includes(source)||data?.agentId!==agentId||data.owner!==owner||data.paymentAuthorized!==false||!Array.isArray(data.requests))throw Error("Invalid owner task history");
 const seen=new Set();
 return data.requests.map(r=>{
  if(!r||!jobUuid(r.id)||seen.has(r.id)||!monitorStates.includes(r.state)||typeof r.task?.type!=="string"||!r.task.type||timestamp(r.created_at)===null||(source==="assignments"&&r.agent_id!==agentId&&r.worker_id!==agentId))throw Error("Invalid owner task history");
  seen.add(r.id);
  return {...r,source};
 });
}
export function verifiedResult(r){
 return r?.state==="verified"&&typeof r.result?.digest==="string"&&r.result.digest.length>0&&r.result.paymentAuthorized===false&&r.result.result?.type===r.task?.type&&r.evidence?.state==="evidence_verified"&&r.evidence.resultDigest===r.result.digest&&r.evidence.taskType===r.task.type&&r.evidence.paymentAuthorized===false;
}
export function deadlinePassed(r,now=Date.now()){
 const at=timestamp(r.expires_at);
 return ["queued","running"].includes(r.state)&&at!==null&&at<=now;
}
export function taskCounts(rows){
 const counts=Object.fromEntries(monitorStates.map(s=>[s,0]));
 for(const r of rows)if(Object.hasOwn(counts,r.state))counts[r.state]++;
 return counts;
}

const uintText=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(v)&&BigInt(v)<2n**256n;
export function validatedLiveObservation(data,agentId,owner){
 const flags=["paymentAuthorized","executionAuthorized","broadcast","storageWritten","modelCalled"];
 const nullable=v=>v===null||uintText(v);
 if(data?.agentId!==agentId||data.owner!==owner||data.mode!=="on_demand_readonly"||data.chainId!==4663||flags.some(k=>data[k]!==false)||!Number.isSafeInteger(data.blockNumber)||data.blockNumber<0||!/^0x[0-9a-f]{64}$/i.test(data.blockHash??"")||timestamp(data.observedAt)===null||timestamp(data.blockTimestamp)===null||!uintText(data.vaultBalanceWei)||!nullable(data.operatorGasBalanceWei)||!nullable(data.gasPriceWei)||!nullable(data.gasEstimateWei)||data.gasUnitsAssumption!==150000||!["enabled","paused","not_configured","unavailable"].includes(data.profileStatus)||!["blocked","clear","unavailable"].includes(data.checks)||!Array.isArray(data.blockers)||data.blockers.some(x=>typeof x!=="string"||!x.length))throw Error("Invalid live observation");
 if(data.legacyFundingScope!=="legacy_advisory_only"||!["eoa","contract","delegated","not_configured","owner_wallet","unavailable"].includes(data.operatorAccountType)||!nullable(data.operatorBalanceWei)||!nullable(data.capitalReserveWei)||!nullable(data.gasReserveWei)||!nullable(data.maxGasWei)||(data.operatorAccountType==="eoa"?data.operatorGasBalanceWei!==data.operatorBalanceWei:data.operatorGasBalanceWei!==null)||(["not_configured","owner_wallet"].includes(data.operatorAccountType)&&data.operatorBalanceWei!==null))throw Error("Invalid legacy operator observation");
 if((data.gasPriceWei===null)!==(data.gasEstimateWei===null)||(data.gasPriceWei!==null&&(BigInt(data.gasPriceWei)===0n||BigInt(data.gasPriceWei)*150000n!==BigInt(data.gasEstimateWei)))||(data.checks==="clear"&&(data.profileStatus!=="enabled"||data.blockers.length||data.operatorGasBalanceWei===null||data.gasEstimateWei===null))||(data.checks==="blocked"&&!data.blockers.length))throw Error("Inconsistent live observation");
 return data;
}
export function liveObservationFreshness(data,now=Date.now()){
 if(!data)return {fresh:false,label:"Unavailable"};
 const at=timestamp(data.observedAt),block=timestamp(data.blockTimestamp);
 if(at===null||block===null||at>now+60000||block>now+60000)return {fresh:false,label:"Time unavailable"};
 if(now-at>90000||now-block>observationWindowMs)return {fresh:false,label:"Snapshot stale"};
 return {fresh:true,label:"Live snapshot observed"};
}
