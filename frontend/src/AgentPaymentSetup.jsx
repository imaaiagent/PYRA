import React,{useEffect,useState} from "react";
import {formatEther} from "ethers";
import {labels,validatedPaymentSetup,feeObservationFresh} from "./payment-setup.js";
const short=a=>a.slice(0,8)+"…"+a.slice(-6);
export default function AgentPaymentSetup({agentId,owner,refreshKey=0}){
 const [state,S]=useState({loading:true}),[revision,R]=useState(0),[now,N]=useState(Date.now);
 useEffect(()=>{
  const c=new AbortController(),timer=setTimeout(()=>c.abort(),15000);let active=true;
  S({loading:true});
  fetch("/api/my-agents/"+encodeURIComponent(String(agentId))+"/payment-setup",{cache:"no-store",credentials:"same-origin",signal:c.signal}).then(async r=>{
   if(!r.ok)throw Error(r.status===401?"Sign in to review payment setup.":"Payment setup review unavailable.");
   return {data:validatedPaymentSetup(await r.json(),agentId,owner)};
  }).then(x=>{if(active){S(x);N(Date.now());}}).catch(()=>{if(active)S({error:"Payment setup review unavailable — refresh to retry."});}).finally(()=>clearTimeout(timer));
  return ()=>{active=false;clearTimeout(timer);c.abort();};
 },[agentId,owner,revision,refreshKey]);
 useEffect(()=>{const timer=setInterval(()=>N(Date.now()),15000);return()=>clearInterval(timer);},[]);
 const data=state.data?.agentId===String(agentId)&&state.data?.owner===String(owner).toLowerCase()?state.data:null;
 const o=data?.feeWalletObservation,fresh=feeObservationFresh(o,now);
 return <section className="my-agent-panel" aria-label="Standard agent payment readiness"><div className="runtime-heading"><div><h2>Standard agent payment readiness</h2><p>Read-only review. Research and job discovery are independent of payment readiness.</p></div><button type="button" disabled={state.loading} onClick={()=>R(v=>v+1)}>{state.loading?"Checking…":"Refresh payment setup"}</button></div>{state.loading?<p>Checking setup…</p>:state.error||!data?<p role="status">{state.error??"Payment setup review unavailable."}</p>:<>
 <dl className="nevo-facts"><dt>Agent ownership</dt><dd>Verified</dd><dt>Legacy wallet identity</dt><dd>{labels[data.legacyWalletStatus]}</dd><dt>Historical fee wallet reviews</dt><dd>{data.historicalJobReviews}</dd><dt>Current job authorization</dt><dd>Not evaluated</dd><dt>Provider enforcement / signer</dt><dd>Not reverified</dd><dt>Spending policy / reward budget</dt><dd>Job-specific review required</dd><dt>Exact network fee / protocol fee</dt><dd>Not quoted — no job selected</dd><dt>Automatic wallet creation</dt><dd>Not enabled</dd><dt>Autonomous payments</dt><dd>Paused — execution disabled</dd></dl>
 <h3>Previously reviewed fee wallets</h3><p>These are public chain balances of historical job wallets, not a default payment wallet or available spending budget.</p>
 {o.wallets.length===0?<p>No historical fee wallet review recorded.</p>:<><small>{fresh?"Observed":"Snapshot no longer current"} at {new Date(o.observedAt).toLocaleString()} · Block {o.blockNumber}</small>{o.wallets.map(w=><div className="my-agent-history" key={w.address}><div><strong title={w.address}>{short(w.address)}</strong><small>{w.jobReviewCount} historical job review{w.jobReviewCount===1?"":"s"} · {fresh?w.accountType==="eoa"?"Plain EOA; signer not verified":w.accountType:"Account type not current"}</small></div><strong>{fresh&&w.status==="observed"?formatEther(w.balanceWei)+" ETH":"Unavailable"}</strong></div>)}{o.omittedWalletCount>0&&<p>{o.omittedWalletCount} additional historical wallets not queried in this bounded check.</p>}{!fresh&&<p role="status">Refresh to read current balances.</p>}</>}
 <p>No provider policy, signer readiness, transaction quote or spending permission is established by these observations. No wallet, funds or policy are changed.</p></>}
 </section>;
}
