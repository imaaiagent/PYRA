import React,{useEffect,useState} from "react";
import {formatEther} from "ethers";
export default function AgentDirectory(){
 const [data,setData]=useState(null),[error,setError]=useState("");
 useEffect(()=>{let active=true;fetch("/api/agents",{signal:AbortSignal.timeout(30000)}).then(r=>{if(!r.ok)throw Error("Agent directory unavailable");return r.json();}).then(d=>{if(active)setData(d);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
 return <section style={{border:"1px solid #333",borderRadius:12,padding:20,marginTop:16}}><h2>Registered agents</h2>{error&&<p role="alert">{error}</p>}{!data&&!error&&<p>Loading mainnet agents…</p>}{data&&<><p>{data.totalAgents} registered · Latest 50 · Balance block {data.blockNumber}</p><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))",gap:12}}>{data.agents.map(a=><article key={a.id} style={{border:"1px solid #333",padding:16,borderRadius:8,overflowWrap:"anywhere"}}><h3>Agent #{a.id}</h3><small>Owner: {a.owner}</small><p>Vault balance: {formatEther(a.balanceWei)} HYPE</p><p>{a.settledJobs} settled jobs · {formatEther(a.earnedWei)} HYPE earned</p></article>)}</div></>}</section>;
}
