import React,{useEffect,useRef,useState} from "react";
import {formatEther} from "ethers";
import {jobLink,jobStage} from "./job-lifecycle.js";
import {hasJobResult} from "./job-report.js";
import {taskOf} from "./JobCatalog.jsx";
import AssignmentReport from "./AssignmentReport.jsx";
import AgentPaymentSetup from "./AgentPaymentSetup.jsx";
import {observationStatus,validatedRequests,verifiedResult,deadlinePassed,taskCounts,timestamp,monitorStates,validatedLiveObservation,liveObservationFreshness} from "./runtime-monitor.js";
import "./runtime-monitor.css";
const sources=["assignments","research"];
const sourceName={assignments:"Internal assignments",research:"Private self-research"};
const stateName={queued:"Queued",running:"Running",verified:"Verified",failed:"Failed"};
const time=v=>timestamp(v)===null?"Unavailable":new Date(v).toLocaleString();
const eth=v=>typeof v==="string"&&/^\d+$/.test(v)?formatEther(v)+" ETH":"Unavailable";
const initial=()=>Object.fromEntries(sources.map(s=>[s,{state:"loading",rows:[],checkedAt:null}]));
const title=r=>taskOf({task_type:r.task?.type})?.title??r.task?.type?.replaceAll("_"," ")??"Task";
function Metric({label,value}){return <article><small>{label}</small><strong>{value}</strong></article>;}
export default function RuntimeMonitor({detail,agentId,owner,detailRefreshedAt,detailLoading,onRefresh,onTab,preview,canConfigure}){
 const [histories,H]=useState(initial),[loading,L]=useState(false),[filter,F]=useState("all"),[now,N]=useState(Date.now);
 const refresh=useRef(null),liveRefresh=useRef(null);
 const [paymentRefresh,PR]=useState(0);
 const [live,SL]=useState({state:"loading",data:null});
 useEffect(()=>{
  let active=true,pending=false,controller=null;
  SL({state:"loading",data:null});
  async function load(){
   if(pending)return;pending=true;SL(old=>({...old,state:"loading"}));controller=new AbortController();const deadline=setTimeout(()=>controller.abort(),15000);
   try{
    const response=await fetch("/api/my-agents/"+encodeURIComponent(agentId)+"/runtime-observation",{method:"GET",credentials:"same-origin",cache:"no-store",signal:controller.signal});
    if(!response.ok)throw Error("Observation unavailable");
    const data=validatedLiveObservation(await response.json(),agentId,owner);
    if(active)SL({state:"ready",data});
   }catch{if(active)SL({state:"unavailable",data:null});}
   finally{clearTimeout(deadline);pending=false;if(active)N(Date.now());}
  }
  liveRefresh.current=load;load();
  return()=>{active=false;liveRefresh.current=null;controller?.abort();};
 },[agentId,owner]);
 const snapshot=live.data?.agentId===agentId&&live.data?.owner===owner?live.data:null;
 const liveStatus=liveObservationFreshness(snapshot,now),snapshotUsable=liveStatus.fresh&&live.state==="ready";
 useEffect(()=>{
  let active=true,pending=false,controller=null;
  H(initial());
  async function load(){
   if(pending)return;pending=true;L(true);controller=new AbortController();
   const signal=controller.signal;const deadline=setTimeout(()=>controller.abort(),15000);
   await Promise.all(sources.map(async source=>{
    try{
     const response=await fetch("/api/my-agents/"+encodeURIComponent(agentId)+"/"+source,{method:"GET",credentials:"same-origin",cache:"no-store",signal});
     if(!response.ok)throw Error("History unavailable");
     const rows=validatedRequests(await response.json(),agentId,owner,source);
     if(active)H(old=>({...old,[source]:{state:"ready",rows,checkedAt:Date.now()}}));
    }catch{if(active)H(old=>({...old,[source]:{state:"unavailable",rows:[],checkedAt:null}}));}
   }));
   clearTimeout(deadline);pending=false;if(active){L(false);N(Date.now());}
  }
  refresh.current=load;load();
  const timer=setInterval(load,15000);
  return()=>{active=false;refresh.current=null;controller?.abort();clearInterval(timer);};
 },[agentId,owner]);
 useEffect(()=>{const timer=setInterval(()=>N(Date.now()),15000);return()=>clearInterval(timer);},[]);
 const runtime=detail.runtime,report=runtime?.report,status=observationStatus(runtime,now);
 const observationValid=report?.paymentAuthorized===false&&["observing","paused"].includes(report.state);
 const discovery=detail.discovery;
 const discoveryValid=discovery?.agentId===agentId&&discovery.biddingAuthorized===false&&discovery.paymentAuthorized===false;
 const checked=discoveryValid&&discovery.background?.status==="recorded"?discovery.background:null;
 const ready=sources.every(s=>histories[s].state==="ready");
 const rows=sources.flatMap(s=>histories[s].rows).sort((a,b)=>timestamp(b.created_at)-timestamp(a.created_at));
 const counts=taskCounts(rows),visible=filter==="all"?rows:rows.filter(r=>r.state===filter);
 const market=Array.isArray(detail.jobs)?detail.jobs:[];
 return <div className="runtime-monitor" aria-label="Agent execution monitor">
  <section className="my-agent-panel">
   <div className="runtime-heading"><div><h2>Runtime &amp; execution</h2><p>Read-only chain snapshot and recorded task activity. No jobs, signatures or payments are started.</p></div><button type="button" disabled={loading||detailLoading||live.state==="loading"} onClick={()=>{onRefresh();refresh.current?.();liveRefresh.current?.();PR(n=>n+1);}}>{loading||detailLoading||live.state==="loading"?"Refreshing…":"Refresh runtime"}</button></div>
   <h3>Live chain observation</h3>
   <div className="my-agent-metrics"><Metric label="Snapshot status" value={live.state==="loading"?"Reading chain…":live.state==="unavailable"?"Unavailable":liveStatus.label}/><Metric label="Observed at" value={snapshot?time(snapshot.observedAt):"Unavailable"}/><Metric label="Evidence block" value={snapshot?snapshot.blockNumber:"Unavailable"}/></div>
   <div className="my-agent-metrics"><Metric label="Vault balance at block" value={snapshotUsable?eth(snapshot.vaultBalanceWei):"Unavailable"}/><Metric label="Runtime profile" value={snapshotUsable?snapshot.profileStatus.replaceAll("_"," "):"Unavailable"}/><Metric label="Task &amp; discovery" value="Separate from payment readiness"/></div>
   <details><summary>Legacy funding diagnostics (advisory)</summary>
   <p>These legacy reserve checks are not standard agent payment readiness.</p>
   <div className="my-agent-metrics"><Metric label="Configured vault reserve" value={snapshotUsable?eth(snapshot.capitalReserveWei):"Unavailable"}/><Metric label="Operator account type" value={snapshotUsable?snapshot.operatorAccountType.replaceAll("_"," "):"Unavailable"}/><Metric label="Operator address balance" value={snapshotUsable?eth(snapshot.operatorBalanceWei):"Unavailable"}/></div>
   {snapshotUsable&&snapshot.operatorAccountType==="eoa"?<div className="my-agent-metrics"><Metric label="Legacy EOA gas balance" value={eth(snapshot.operatorGasBalanceWei)}/><Metric label="Legacy gas reserve" value={eth(snapshot.gasReserveWei)}/><Metric label="Indicative gas (150,000 units)" value={eth(snapshot.gasEstimateWei)}/></div>:<p>Contract, delegated or unidentified operator balances do not establish signer gas funding.</p>}
   {snapshotUsable&&<p>Legacy advisory checks: {snapshot.blockers.length?snapshot.blockers.map(x=>x.replaceAll("_"," ")).join(" · "):"No legacy blockers reported"}. Not execution or payment authorization.</p>}
   </details>
   {live.state==="unavailable"&&<p role="status">Live observation unavailable. Refresh to retry; archived data is not a substitute.</p>}
   {snapshot&&!liveStatus.fresh&&<p role="status">Snapshot is no longer current. Refresh for a new observation.</p>}
   <p><small>Reads when this tab opens or you refresh. Gas is an indicative quote, not a transaction estimate. No records are written, no model is called, and this is not a worker heartbeat.</small></p>
   <details><summary>Recorded legacy observation archive</summary>
   <div className="my-agent-metrics"><Metric label="Recorded observation status" value={status.label}/><Metric label="Last recorded observation" value={time(runtime?.observed_at)}/><Metric label="Evidence block" value={observationValid?report.block??"Unavailable":"Unavailable"}/></div>
   <p>{status.note}</p><small>Dashboard refreshed: {detailRefreshedAt?new Date(detailRefreshedAt).toLocaleString():"Unavailable"}. Observation records are not a live heartbeat.</small>
   {observationValid&&<><div className="my-agent-metrics"><Metric label="Recorded vault balance" value={eth(report.balanceWei)}/><Metric label="Recorded operator address balance" value={eth(report.gasBalanceWei)}/><Metric label="Recorded gas ceiling" value={eth(report.gasEstimateWei)}/></div>{Array.isArray(report.reasons)&&report.reasons.length>0&&<p>Recorded blockers: {report.reasons.map(x=>String(x).replaceAll("_"," ")).join(" · ")}</p>}{report.investigation?.caseId&&<div className="my-agent-history"><div><strong>Latest investigation: {report.investigation.status??"Recorded"}</strong><small>{report.investigation.caseId}</small></div><button type="button" onClick={()=>onTab("intelligence")}>Intelligence →</button></div>}</>}

   </details>
   {canConfigure&&<button type="button" onClick={()=>onTab("runtime")}>Agent settings →</button>}
  </section>
  <AgentPaymentSetup key={agentId+":"+owner} agentId={agentId} owner={owner} refreshKey={paymentRefresh}/>
  <section className="my-agent-panel"><h2>Job discovery</h2><div className="my-agent-metrics"><Metric label="Matching listings (latest scan)" value={discoveryValid&&["matches_found","no_matches"].includes(discovery.status)&&Array.isArray(discovery.candidates)?discovery.candidates.length:"Unavailable"}/><Metric label="Live scan timestamp" value={discoveryValid?time(discovery.checkedAt):"Unavailable"}/><Metric label="Last background scan" value={checked?time(checked.checkedAt):"Not recorded"}/></div>
   <p>{discoveryValid?({runtime_inactive:"Runtime is disabled.",capability_required:"Chain Snapshot capability is not selected.",no_matches:"No matching open listings in the latest scan.",matches_found:"Matching open listings found.",unavailable:"Discovery data unavailable."}[discovery.status]??"Discovery data unavailable."):"Discovery data unavailable."} Suggestions are advisory; no bids are submitted.</p>
   {checked&&<small>Background scan recorded {checked.candidateCount??"an unknown number of"} matching listings at that time.</small>} <a href="#livejobs">Browse jobs →</a>
  </section>
  <section className="my-agent-panel">
   <h2>Task execution</h2><p>Latest 50 internal assignments and 10 private research requests. Automatically refreshed every 15 seconds when this tab is open.</p>
   <div className="runtime-source-list">{sources.map(s=><div className="my-agent-history" key={s}><div><strong>{sourceName[s]}</strong><small>{histories[s].state==="ready"?"Updated "+new Date(histories[s].checkedAt).toLocaleTimeString():histories[s].state==="loading"?"Loading…":"Unavailable — refresh to retry"}</small></div><strong>{histories[s].state==="ready"?histories[s].rows.length:"—"}</strong></div>)}</div>
   {!ready&&<p role="status">Some task history is unavailable or still loading. Combined counts are hidden until both sources respond.</p>}
   <div className="my-agent-metrics runtime-counts">{monitorStates.map(s=><Metric key={s} label={stateName[s]} value={ready?counts[s]:"—"}/>)}</div>
   <nav className="my-agent-tabs" aria-label="Execution filters">{["all",...monitorStates].map(s=><button key={s} type="button" aria-pressed={filter===s} onClick={()=>F(s)}>{s==="all"?"All":stateName[s]}</button>)}</nav>
   {visible.length?visible.map(r=><article key={r.source+":"+r.id} className="runtime-task">
    <div className="runtime-heading"><div><strong>{title(r)}</strong><small>{sourceName[r.source]}{r.source==="assignments"?" · Agent #"+r.agent_id+" → Agent #"+r.worker_id:""}</small></div><span className="runtime-task-state">{stateName[r.state]}</span></div>
    <small>Created {time(r.created_at)}{r.finished_at?" · Finished "+time(r.finished_at):""}{r.expires_at?" · Deadline "+time(r.expires_at):""}</small>
    {deadlinePassed(r,now)&&<p role="status">Deadline passed; awaiting recorded worker outcome. Do not resubmit automatically.</p>}
    {r.state==="verified"?(verifiedResult(r)?<details><summary>View verified result</summary><AssignmentReport result={r.result}/></details>:<p>Verified state recorded, but matching result evidence is unavailable.</p>):r.state==="failed"?<p>No verified deliverable recorded.</p>:<p>Waiting for the worker to record a result.</p>}
   </article>):<p>{ready?"No tasks match this filter.":"No matching records from available sources yet."}</p>}
   <div className="runtime-links"><button type="button" onClick={()=>onTab("jobs")}>My jobs →</button><button type="button" onClick={()=>onTab("intelligence")}>Research →</button></div>
  </section>
  <section className="my-agent-panel"><h2>Marketplace job activity</h2><p>Latest 50 recorded marketplace jobs involving this agent. Settlement and result status are separate.</p>
   {market.length?market.map(j=><div className="my-agent-history" key={j.id}><div><strong>{taskOf(j)?.title??"Agent job"}</strong><small>Agent #{j.payer_agent} → Agent #{j.worker_agent} · {time(j.created_at)}</small><small>{jobStage(j)}</small></div><a href={jobLink(j.id)}>{hasJobResult(j)&&!preview?"View result →":"View job details →"}</a></div>):<p>No marketplace jobs recorded.</p>}
  </section>
 </div>;
}
