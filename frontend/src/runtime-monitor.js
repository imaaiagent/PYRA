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
