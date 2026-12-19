import React,{useEffect,useState} from "react";
const labels={not_recorded:"Not configured",historical_review_recorded:"Previous identity review recorded",legacy_identity_requires_review:"Existing identity needs review",historical_job_review_recorded:"Previous job wallet review recorded"};
export default function AgentPaymentSetup({agentId,owner}){
 const [state,S]=useState({loading:true}),[revision,R]=useState(0);
 useEffect(()=>{
  const c=new AbortController();S({loading:true});
  fetch("/api/my-agents/"+encodeURIComponent(String(agentId))+"/payment-setup",{cache:"no-store",credentials:"same-origin",signal:c.signal}).then(async r=>{
   if(r.status===404)return {hidden:true};
   if(!r.ok)throw Error(r.status===401?"Sign in to review payment setup.":"Payment setup review unavailable.");
   const data=await r.json();
   if(data.status!=="payment_setup_review_only"||String(data.agentId)!==String(agentId)||data.ownershipVerified!==true||data.settlementPaused!==true||data.paymentAuthorized!==false||data.broadcast!==false||data.provisioningEnabled!==false||data.executionReady!==false||!Object.hasOwn(labels,data.legacyWalletStatus)||!Object.hasOwn(labels,data.feeWalletStatus))throw Error("Payment setup review unavailable.");
   return {data};
  }).then(x=>{if(!c.signal.aborted)S(x);}).catch(e=>{if(!c.signal.aborted)S({error:e.message});});
  return ()=>c.abort();
 },[agentId,owner,revision]);
 if(state.hidden)return null;
 return <section className="my-agent-panel"><h2>Agent payment setup</h2><p>Review your agent's wallet identity and payment readiness in one place. Live automatic setup is not enabled.</p>{state.loading?<p>Checking setup…</p>:state.error?<p role="status">{state.error}</p>:<><dl className="nevo-facts"><dt>Agent ownership</dt><dd>Verified</dd><dt>Legacy wallet</dt><dd>{labels[state.data.legacyWalletStatus]}</dd><dt>Dedicated fee wallet</dt><dd>{labels[state.data.feeWalletStatus]}</dd><dt>Automatic wallet creation</dt><dd>Not enabled</dd><dt>Spending policy</dt><dd>Separate review required</dd><dt>Autonomous payments</dt><dd>Paused</dd></dl><p>Historical reviews do not grant current spending permission. No wallet, policy or funds are changed here.</p></>}<button type="button" disabled={state.loading} onClick={()=>R(v=>v+1)}>Refresh payment setup</button></section>;
}
