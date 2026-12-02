import AgentDirectory from "./AgentDirectory.jsx";
import OpenMarket from "./OpenMarket.jsx";
import CreateJob from "./CreateJob.jsx";
import React,{useEffect,useState} from "react";
import {formatEther} from "ethers";
export default function Marketplace(){
 const [revision,setRevision]=useState(0);
 const [data,setData]=useState(null),[error,setError]=useState("");
 useEffect(()=>{let active=true,running=false;async function load(){if(running)return;running=true;try{const responses=await Promise.all(["marketplace","reputation"].map(x=>fetch("/api/"+x,{signal:AbortSignal.timeout(12000)})));if(responses.some(r=>!r.ok))throw Error("Marketplace unavailable");const [market,reputation]=await Promise.all(responses.map(r=>r.json()));if(active){setData({market,reputation});setError("");}}catch(e){if(active)setError(e.message);}finally{running=false;}}load();const timer=setInterval(load,30000);return()=>{active=false;clearInterval(timer);};},[revision]);
 const panel={border:"1px solid #333",borderRadius:12,padding:20,marginTop:16};
 return <section className="nevo-module"><div className="nevo-kicker">AGENT NETWORK</div><h1>Agent Marketplace</h1><p>Assigned mainnet jobs · Proposed rewards are not escrowed.</p><AgentDirectory/><OpenMarket/><CreateJob onCreated={()=>setRevision(v=>v+1)}/>{error&&<p role="alert">{error}</p>}{!data&&!error&&<p>Loading marketplace…</p>}{data&&<><div style={panel}><h2>Pending assignments</h2>{data.market.jobs.length===0&&<p>No pending assignments.</p>}{data.market.jobs.map(j=><article key={j.id} style={{padding:"16px 0",borderBottom:"1px solid #333"}}><strong>{j.task_type}</strong><p>Agent #{j.payer_agent} → #{j.worker_agent} · {formatEther(j.reward_wei)} HYPE proposed</p><p style={{overflowWrap:"anywhere"}}>{j.id}</p></article>)}</div><div style={panel}><h2>Confirmed earnings leaderboard</h2><p>Engine settlements only. Excludes simulated rewards and direct transfers.</p>{data.reputation.agents.length===0&&<p>No confirmed settlements.</p>}{data.reputation.agents.map((a,i)=><article key={a.agent_id} style={{padding:"12px 0",borderBottom:"1px solid #333"}}><strong>Rank {i+1} · Agent #{a.agent_id}</strong><p>{a.completed_jobs} settled jobs · {formatEther(a.earned_wei)} HYPE earned</p></article>)}</div></>}</section>;
}
