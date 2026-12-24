import {ELYSIUM as ROBINHOOD_CONFIG} from "./elysium-mainnet.js";
import {AnalysisText} from "./ProductUI.jsx";
import React,{useEffect,useRef,useState} from "react";
import {BrowserProvider,parseEther,formatEther,sha256,toUtf8Bytes} from "ethers";
const initial={agentId:"",name:"",profile:"observer",capitalReserve:"0.001",gasReserve:"0.001",maxGas:"0.0002",minProfit:"0.0001",computeEstimate:"0",enabled:true};
const fmt=v=>v==null?"Unavailable":formatEther(v)+" ETH";
const recommendations={resolve_funding_or_policy:"Resolve funding or policy blockers",review_eligible_listings:"Review eligible listings",continue_observation:"Continue observation"};
function Memory({memory}){
 if(!memory)return <p><small>No memory analysis recorded for this case.</small></p>;
 return <div className="nevo-panel" aria-label="Agent memory">
  <div className="nevo-kicker">MEMORY / RULE-BASED ANALYSIS</div>
  <h3>{recommendations[memory.recommendation]??"Recommendation unavailable"}</h3>
  <div className="nevo-metrics"><article><small>Prior cases reviewed</small><strong>{memory.priorCases}</strong></article><article><small>Change in eligible listings</small><strong>{memory.profitableListingDelta==null?"—":memory.profitableListingDelta>0?"+"+memory.profitableListingDelta:memory.profitableListingDelta}</strong></article></div>
  {memory.previousCaseId&&<p>Previous case: <code>{memory.previousCaseId}</code></p>}
  <p>Recurring blockers: {memory.recurringBlockers?.length?memory.recurringBlockers.join(" · ").replaceAll("_"," "):"None identified"}</p>
  <small>Rule-based memory has no inference charge · No transaction authorized</small>
 </div>;
}
function AIAnalysis({inference}){
 if(!inference)return <p><small>No inference record for this case.</small></p>;
 const settled=inference.state==="settled",uncertain=inference.state==="uncertain";
 const cost=v=>typeof v==="string"&&/^\d+$/.test(v)?fmt(v):"Unavailable";
 return <section className="nevo-panel" aria-label="AI analysis">
  <div className="nevo-kicker">AI ANALYSIS / {settled?"COMPLETED":uncertain?"REVIEW REQUIRED":"NOT RUN"}</div>
  {settled?<><h3>Model analysis</h3><AnalysisText value={inference.analysis}/><p>Model: {inference.model||"Unavailable"}</p><div className="nevo-metrics">{[["Input tokens",inference.inputTokens],["Output tokens",inference.outputTokens],["Reserved ceiling",cost(inference.maxCostWei)],["Settled tariff",cost(inference.chargedWei)]].map(([label,value])=><article key={label}><small>{label}</small><strong>{value??"Unavailable"}</strong></article>)}</div><small>Configured token tariff · Provider invoice not verified</small></>:uncertain?<><p>Provider outcome or settlement is uncertain. Reserved credit remains held pending reconciliation.</p><p>Reserved ceiling: {cost(inference.maxCostWei)}</p></>:<p>{inference.reason==="prepaid_inference_accounting_required"?"AI analysis needs a separate inference budget. Agent profile and recorded job results are unaffected.":"Analysis not run: "+String(inference.reason||"not authorized").replaceAll("_"," ")+ "."}</p>}
  {inference.requestId&&<p>Request: <code>{inference.requestId}</code></p>}
  <small>Advisory analysis only · No transaction execution authorized</small>
 </section>;
}
function Investigation({record}){
 if(!record)return <p>No investigation recorded yet.</p>;
 const {evidence,findings}=record;
 return <section className="nevo-panel" aria-label="Latest case file">
  <div className="nevo-kicker">CASE FILE / {record.status==="blocked"?"BLOCKED":"REVIEWED"}</div>
  <h3>{record.caseId}</h3>
  <p>Directive: {record.directive.replaceAll("_"," ")}</p>
  <div className="nevo-metrics"><article><small>Evidence block</small><strong>{evidence.blockNumber}</strong></article><article><small>Listings reviewed</small><strong>{evidence.listingCount}</strong></article><article><small>Meets profit target</small><strong>{findings.profitableListings}</strong></article></div>
  <p>Block hash: <code>{evidence.blockHash}</code></p>
  {findings.blockingReasons.length>0&&<p>Blocked by: {findings.blockingReasons.join(" · ")}</p>}
  <small>Observation only · No execution or payment authorized</small><details><summary>Memory and AI analysis</summary><Memory memory={record.memory}/><AIAnalysis inference={record.inference}/></details>
 </section>;
}
function CaseHistory({agentId}){
 const [open,setOpen]=useState(false),[revision,setRevision]=useState(0),[state,setState]=useState({loading:false,cases:[],error:""});
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();let active=true;
  const timer=setTimeout(()=>controller.abort(),12000);
  setState({loading:true,cases:[],error:""});
  (async()=>{try{
   const response=await fetch("/api/runtime/cases/"+encodeURIComponent(agentId),{signal:controller.signal});
   if(!response.ok)throw Error("Case history unavailable");
   const data=await response.json();
   if(data.agentId!==String(agentId)||!Array.isArray(data.cases))throw Error("Invalid case history");
   if(active)setState({loading:false,cases:data.cases.slice(0,30),error:""});
  }catch(e){if(active)setState({loading:false,cases:[],error:e.name==="AbortError"?"Case history request timed out":"Case history unavailable"});}
  finally{clearTimeout(timer);}})();
  return()=>{active=false;clearTimeout(timer);controller.abort();};
 },[agentId,open,revision]);
 return <section className="nevo-panel" aria-label="Investigation history">
  <div className="nevo-actions"><button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?"Hide case history":"View case history"}</button>{open&&<button type="button" disabled={state.loading} onClick={()=>setRevision(v=>v+1)}>Refresh cases</button>}</div>
  {open&&<><h3>Investigation archive</h3><small>Latest 30 recorded investigations · newest first</small>
  {state.loading?<p role="status">Loading case history…</p>:state.error?<p role="alert">{state.error}</p>:state.cases.length===0?<p>No investigations recorded yet.</p>:state.cases.map(item=><details key={item.slot} className="nevo-panel"><summary>{item.investigation?.caseId??"Case "+item.slot} · {item.investigation?.status??"Unknown"} · {new Date(item.created_at).toLocaleString()}</summary><Investigation record={item.investigation}/></details>)}</>}
 </section>;
}
function BudgetConfiguration({agentId,onSaved}){
 const [limit,setLimit]=useState("0"),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 async function save(e){
  e.preventDefault();if(busy)return;setBusy(true);setError("");setNotice("");
  try{
   if(!window.ethereum)throw Error("Connect MetaMask");
   if(!/^\d+(?:\.\d{1,18})?$/.test(limit))throw Error("Enter a non-negative ETH amount");
   const dailyLimitWei=parseEther(limit).toString();
   if(BigInt(dailyLimitWei)>=2n**256n)throw Error("Daily limit too large");
   const p=new BrowserProvider(window.ethereum);await p.send("eth_requestAccounts",[]);
   if((await p.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain");
   const input={agentId,dailyLimitWei,expiresAt:Math.floor(Date.now()/1000)+240};
   const message=["VERION inference spending limit","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault+"","Agent: "+agentId,"Daily limit wei: "+dailyLimitWei,"Signature expiry: "+input.expiresAt].join("\n");
   input.signature=await(await p.getSigner()).signMessage(message);
   const response=await fetch("/api/runtime/inference/budget",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),signal:AbortSignal.timeout(20000)});
   if(!response.ok)throw Error("Budget request rejected or unavailable. Verify ownership and refresh the account before retrying.");
   const result=await response.json();
   if(result.agentId!==agentId||result.dailyLimitWei!==dailyLimitWei||result.paymentAuthorized!==false)throw Error("Unexpected budget response. Refresh before retrying.");
   setNotice("Daily limit saved. No funds moved.");onSaved();
  }catch(e){setError(e.message);}finally{setBusy(false);}
 }
 return <form className="nevo-form" onSubmit={save}>
  <h3>Configure daily spending limit</h3>
  <label>Daily inference limit (ETH)<input required inputMode="decimal" value={limit} onChange={e=>setLimit(e.target.value)} disabled={busy}/></label>
  <p>Set zero to prevent new inference reservations. Only the registered owner can sign this configuration. Existing reservations are not cancelled.</p>
  <button type="submit" disabled={busy}>{busy?"Awaiting signature or confirmation…":"Sign spending limit"}</button>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 </form>;
}
function DirectDeposit({agentId,recipient,onHash,disabled=false}){
 const [amount,setAmount]=useState(""),[quote,setQuote]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[submitted,setSubmitted]=useState(false);
 async function preflight(){
  if(!window.ethereum)throw Error("Connect MetaMask");
  if(!/^\d+(?:\.\d{1,18})?$/.test(amount))throw Error("Enter a valid ETH amount");
  const amountWei=parseEther(amount).toString();
  if(BigInt(amountWei)<=0n||BigInt(amountWei)>=2n**256n)throw Error("Invalid deposit amount");
  const provider=new BrowserProvider(window.ethereum);await provider.send("eth_requestAccounts",[]);
  if((await provider.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain");
  const signer=await provider.getSigner(),sender=(await signer.getAddress()).toLowerCase();
  const response=await fetch("/api/runtime/inference/deposit-preflight",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({agentId,sender,amountWei}),signal:AbortSignal.timeout(20000),cache:"no-store"});
  if(!response.ok)throw Error("Deposit preflight rejected. Verify funding availability and agent ownership. No transfer initiated.");
  const data=await response.json();
  if(data.agentId!==agentId||data.sender!==sender||data.recipient!==recipient||!/^0x[0-9a-f]{40}$/.test(data.recipient)||data.amountWei!==amountWei||data.chainId!==4663||data.paymentAuthorized!==false||data.broadcast!==false||!Number.isSafeInteger(data.minConfirmations)||data.minConfirmations<12)throw Error("Invalid deposit preflight");
  return {provider,signer,data};
 }
 async function review(e){
  e.preventDefault();if(busy||disabled||submitted)return;setBusy(true);setQuote(null);setMessage("");
  try{const {data}=await preflight();setQuote(data);}
  catch(e){setMessage(e.message);}finally{setBusy(false);}
 }
 async function send(){
  if(busy||disabled||submitted||!quote)return;setBusy(true);setMessage("");
  let requested=false;
  try{
   const {provider,signer,data}=await preflight();
   if(data.sender!==quote.sender||data.recipient!==quote.recipient||data.amountWei!==quote.amountWei||data.minConfirmations!==quote.minConfirmations)throw Error("Deposit details changed. Review again.");
   if((await provider.getNetwork()).chainId!==4663n||(await signer.getAddress()).toLowerCase()!==data.sender)throw Error("Wallet changed. Review again.");
   requested=true;
   const tx=await signer.sendTransaction({to:data.recipient,value:BigInt(data.amountWei),chainId:4663,data:"0x"});
   setSubmitted(true);setQuote(null);onHash(tx.hash);
   setMessage("Transaction submitted: "+tx.hash+". Save this hash. Wait for "+data.minConfirmations+" confirmations, then sign the claim below. Credit has not been added yet.");
  }catch(e){
   setQuote(null);
   if(requested&&e.code!=="ACTION_REJECTED"){setSubmitted(true);setMessage("Transfer outcome unknown. Check wallet transaction history before taking any further action. Do not send again.");}
   else setMessage(e.code==="ACTION_REJECTED"?"Wallet request rejected. No deposit confirmed.":e.message);
  }finally{setBusy(false);}
 }
 return <section className="nevo-panel" aria-label="Direct inference deposit">
  <h3>Fund inference account</h3>
  <p>Native ETH on Robinhood Chain only. Deposits are prepaid inference credit, not vault capital or gas balance. No automatic withdrawal is available. Gas is paid by your wallet.</p>
  <form className="nevo-form" onSubmit={review}>
   <label>Deposit amount (ETH)<input required inputMode="decimal" value={amount} disabled={busy||disabled||submitted} onChange={e=>{setAmount(e.target.value);setQuote(null);}}/></label>
   <button type="submit" disabled={busy||disabled||submitted}>Review deposit</button>
  </form>
  {quote&&<div className="nevo-panel"><p>Agent #{agentId} · {fmt(quote.amountWei)}</p><p>Recipient: <code>{quote.recipient}</code></p><p>Sender: <code>{quote.sender}</code></p><p>Network: Robinhood Chain · {quote.minConfirmations} confirmations required before claim.</p><button type="button" disabled={busy||disabled||submitted} onClick={send}>Confirm in wallet</button><button type="button" disabled={busy} onClick={()=>setQuote(null)}>Cancel review</button></div>}
  {message&&<p role="status" style={{overflowWrap:"anywhere"}}>{message}</p>}
 </section>;
}
function FundingClaim({agentId,onSaved}){
 const [availability,setAvailability]=useState(null),[txHash,setTxHash]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 async function check(){
  try{
   const r=await fetch("/api/runtime/inference/funding",{signal:AbortSignal.timeout(12000)});
   if(!r.ok)throw Error("Funding unavailable");
   const data=await r.json();
   if(data.enabled===true&&data.chainId===4663&&/^0x[0-9a-f]{40}$/.test(data.recipient||"")){setAvailability(data);return data;}
   setAvailability({enabled:false});return null;
  }catch{setAvailability({enabled:false});return null;}
 }
 useEffect(()=>{check();},[]);
 async function claim(e){
  e.preventDefault();if(busy)return;setBusy(true);setMessage("");
  try{
   const config=await check();if(!config)throw Error("Funding is not available");
   const hash=txHash.trim().toLowerCase();if(!/^0x[0-9a-f]{64}$/.test(hash))throw Error("Enter a valid deposit transaction hash");
   if(!window.ethereum)throw Error("Connect MetaMask");
   const p=new BrowserProvider(window.ethereum);await p.send("eth_requestAccounts",[]);
   if((await p.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain");
   const input={agentId,txHash:hash};
   const signed=["VERION inference credit claim","Chain: 4663","Agent: "+agentId,"Transaction: "+hash,"Recipient: "+config.recipient].join("\n");
   input.signature=await(await p.getSigner()).signMessage(signed);
   const r=await fetch("/api/runtime/inference/claim",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),signal:AbortSignal.timeout(20000)});
   if(!r.ok)throw Error("Claim not confirmed. Refresh balance before retrying. Do not send another deposit.");
   const result=await r.json();
   if(result.agentId!==agentId||result.txHash!==hash||result.paymentAuthorized!==false||!/^\d+$/.test(result.creditedWei||""))throw Error("Claim response unavailable. Refresh before retrying.");
   setMessage("Verified inference credit: "+fmt(result.creditedWei));onSaved();
  }catch(e){setMessage(e.message);}finally{setBusy(false);}
 }
 return <section className="nevo-panel" aria-label="Inference funding">
  <div className="nevo-kicker">INFERENCE FUNDING</div>
  <h3>Claim verified deposit</h3>
  {!availability?<p>Checking funding availability…</p>:!availability.enabled?<p>Funding is not available. Do not send funds.</p>:<form className="nevo-form" onSubmit={claim}>
   <p>Claim an existing qualifying deposit using its transaction hash. At least {availability.minConfirmations} confirmations are required. This form does not initiate a transfer.</p>
   <label>Deposit transaction hash<input required value={txHash} onChange={e=>setTxHash(e.target.value)} disabled={busy}/></label>
   <button type="submit" disabled={busy}>{busy?"Verifying claim…":"Sign and verify claim"}</button>
  </form>}
  {availability?.enabled&&availability.directDepositEnabled===true&&<DirectDeposit key={agentId+":"+availability.recipient} agentId={agentId} recipient={availability.recipient} disabled={busy} onHash={setTxHash}/>}
  <button type="button" disabled={busy} onClick={check}>Check funding availability</button>
  {message&&<p role="status">{message}</p>}
 </section>;
}
function NativeTrial({agentId}){
 const [status,setStatus]=useState(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[confirmed,setConfirmed]=useState(false);
 useEffect(()=>{
  const clear=()=>{setStatus(null);setConfirmed(false);setNotice("Wallet changed. Check your trial status again.");};
  const wallet=window.ethereum;
  wallet?.on?.("accountsChanged",clear);wallet?.on?.("chainChanged",clear);
  return()=>{wallet?.removeListener?.("accountsChanged",clear);wallet?.removeListener?.("chainChanged",clear);};
 },[agentId]);
 async function request(action){
  if(busy)return;
  setBusy(true);setNotice("");setConfirmed(false);setStatus(null);
  try{
   if(!window.ethereum)throw Error("Connect your owner wallet.");
   const p=new BrowserProvider(window.ethereum);
   await p.send("eth_requestAccounts",[]);
   if((await p.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain.");
   const signer=await p.getSigner(),owner=(await signer.getAddress()).toLowerCase();
   const input={agentId,expiresAt:Math.floor(Date.now()/1000)+240};
   const read=action==="status";
   const message=[read?"VERION native trial status v1":"VERION one-time native investigation v1","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault+"","Agent: "+agentId,"Signature expiry: "+input.expiresAt,read?"Read only":"No payment authorization"].join("\n");
   input.signature=await signer.signMessage(message);
   const response=await fetch("/api/runtime/trial/"+action,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),cache:"no-store",signal:AbortSignal.timeout(50000)});
   if(!response.ok)throw Error("Trial request rejected or unavailable. Check status before trying again.");
   const result=await response.json();
   const accounts=await p.send("eth_accounts",[]);
   if(accounts[0]?.toLowerCase()!==owner||(await p.getNetwork()).chainId!==4663n)throw Error("Wallet changed. Check status again.");
   if(result.agentId!==agentId||result.paymentAuthorized!==false||!["unused","reserved","completed","uncertain"].includes(result.state))throw Error("Unexpected trial response. Check status again.");
   if(read&&(typeof result.enabled!=="boolean"||typeof result.used!=="boolean"||result.used!==(result.state!=="unused")))throw Error("Invalid trial status.");
   setStatus(read?result:{...result,used:true,enabled:false});
   setNotice(result.state==="uncertain"?"Execution outcome is uncertain. No automatic retry; check status again.":result.state==="reserved"?"Trial reserved. Check status later.":"");
  }catch(e){setNotice(e.code==="ACTION_REJECTED"?"Wallet signature rejected.":e.message||"Trial unavailable. Check status again.");}finally{setBusy(false);}
 }
 const available=status?.enabled===true&&status?.used===false&&status?.state==="unused";
 return <section className="nevo-panel" aria-label="Native agent free trial">
 <div className="nevo-kicker">NATIVE INTELLIGENCE</div><h3>One free investigation</h3>
 <p>One AI analysis per owner wallet, across all agents. No inference deposit or payment authorization required. An eligible reviewed investigation is required.</p>
 <div className="nevo-metrics"><article><small>Free investigations remaining</small><strong>{status?status.used?"0 / 1":status.enabled?"1 / 1":"Unavailable":"Check status"}</strong></article></div>
 <div className="nevo-actions"><button type="button" disabled={busy} onClick={()=>request("status")}>{busy?"Checking / processing…":"Check trial status"}</button></div>
 {available&&<><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/> I understand this consumes my one-time trial, including uncertain provider outcomes.</label><div className="nevo-actions"><button type="button" disabled={busy||!confirmed} onClick={()=>request("execute")}>Run free investigation</button></div></>}
 {status?.used&&<p>Trial status: {status.state}. Need more AI usage? Connect your own agent below.</p>}
 {status?.state==="completed"&&typeof status.analysis==="string"&&<div className="nevo-panel"><h3>Saved AI analysis</h3><p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{status.analysis}</p><small>Advisory only · No payment authorized</small></div>}
 {status?.enabled===false&&!status.used&&<p>Native trial is currently unavailable. You can connect an external agent when enabled.</p>}
 {notice&&<p role="status">{notice}</p>}
 </section>;
}
function ExternalJobProposal({agentId}){
 const [jobId,setJobId]=useState(""),[result,setResult]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const bytes=new TextEncoder().encode(result).length;
 async function review(){
 if(busy)return;setBusy(true);setNotice("");
 try{
 if(!window.ethereum)throw Error("Connect your owner wallet.");
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(jobId))throw Error("Invalid job ID.");
 const p=new BrowserProvider(window.ethereum);await p.send("eth_requestAccounts",[]);
 if((await p.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain.");
 const signer=await p.getSigner(),owner=(await signer.getAddress()).toLowerCase();
 const input={agentId,jobId,expiresAt:Math.floor(Date.now()/1000)+240};
 const message=["VERION external job evidence review v1","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault+"","Agent: "+agentId,"Job: "+jobId,"Signature expiry: "+input.expiresAt,"Read only. No payment authorization."].join("\n");
 input.signature=await signer.signMessage(message);
 const res=await fetch("/api/external/jobs/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});
 if(res.status===503)throw Error("Evidence review is not enabled.");
 if(!res.ok)throw Error("Evidence not verified. Check assignment, submitted snapshot and confirmations.");
 const v=await res.json();
 if((await p.send("eth_accounts",[]))[0]?.toLowerCase()!==owner||(await p.getNetwork()).chainId!==4663n)throw Error("Wallet changed.");
 if(v.jobId!==jobId||v.agentId!==agentId||v.state!=="evidence_verified"||v.paymentAuthorized!==false||!Number.isSafeInteger(v.confirmations)||v.confirmations<12||!Number.isSafeInteger(v.blockNumber)||!/^0x[0-9a-fA-F]{64}$/.test(v.blockHash||"")||!/^[0-9a-f]{64}$/.test(v.resultDigest||""))throw Error("Unexpected verification response.");
 setNotice("Evidence verified at block "+v.blockNumber+" ("+v.confirmations+" confirmations). No payment authorized. Review is a point-in-time check.");
 }catch(e){setNotice(e.code==="ACTION_REJECTED"?"Wallet signature rejected.":e.message||"Review unavailable.");}finally{setBusy(false);}
 }
 async function submit(e){
  e.preventDefault();if(busy)return;
  setBusy(true);setNotice("");
  try{
   if(!window.ethereum)throw Error("Connect your owner wallet.");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(jobId)||!result.trim()||bytes>2048||result.includes("\0"))throw Error("Invalid job ID or result.");
   const p=new BrowserProvider(window.ethereum);await p.send("eth_requestAccounts",[]);
   if((await p.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain.");
   const signer=await p.getSigner(),owner=(await signer.getAddress()).toLowerCase();
   const input={agentId,jobId,result,expiresAt:Math.floor(Date.now()/1000)+240};
   const digest=sha256(toUtf8Bytes(result)).slice(2);
   const message=["VERION external job result proposal v1","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault+"","Agent: "+agentId,"Job: "+jobId,"Result SHA256: "+digest,"Signature expiry: "+input.expiresAt,"Review only. No payment authorization."].join("\n");
   input.signature=await signer.signMessage(message);
   const accounts=await p.send("eth_accounts",[]);
   if(accounts[0]?.toLowerCase()!==owner||(await p.getNetwork()).chainId!==4663n)throw Error("Wallet changed.");
   const body=JSON.stringify(input);if(new TextEncoder().encode(body).length>4096)throw Error("Encoded request too large.");
   const response=await fetch("/api/external/jobs/propose",{method:"POST",headers:{"Content-Type":"application/json"},body,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});
   if(response.status===503)throw Error("Job proposals are not enabled on this deployment.");
   if(!response.ok)throw Error("Proposal rejected. Check ownership, assigned job and availability.");
   const saved=await response.json();
   if(saved.jobId!==jobId||saved.agentId!==agentId||saved.resultDigest!==digest||saved.state!=="awaiting_review"||saved.paymentAuthorized!==false)throw Error("Unexpected response. Verify status before retrying.");
   setNotice("Result submitted for review. No payment authorized.");
  }catch(e){setNotice(e.code==="ACTION_REJECTED"?"Wallet signature rejected.":e.message||"Proposal unavailable.");}finally{setBusy(false);}
 }
 return <details className="nevo-panel"><summary>Submit external job result</summary><p>Experimental, requires deployment activation and your owner signature. Only assigned pending jobs are eligible. Do not include secrets. Submission does not approve payment or guarantee a reward.</p><form className="nevo-form" onSubmit={submit}><label>Assigned job ID<input required value={jobId} disabled={busy} onChange={e=>setJobId(e.target.value.trim().toLowerCase())}/></label><label>Result proposal<textarea required value={result} disabled={busy} onChange={e=>setResult(e.target.value)} maxLength={2048}/></label><small>{bytes} / 2048 UTF-8 bytes</small><button type="submit" disabled={busy||!jobId||!result.trim()||bytes>2048}>{busy?"Submitting…":"Sign and submit for review"}</button></form><button type="button" disabled={busy||!jobId} onClick={review}>Verify submitted evidence</button>{notice&&<p role="status">{notice}</p>}</details>;
}
function ExternalBidPolicy({agentId,credential,locked}){
 const [minimum,setMinimum]=useState("0.0001"),[maximum,setMaximum]=useState("1"),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 async function authorize(e){
 e.preventDefault();if(busy||locked)return;setBusy(true);setNotice("");
 try{
 const minimumAskWei=parseEther(minimum).toString(),maxBids=Number(maximum),now=Math.floor(Date.now()/1000);
 if(BigInt(minimumAskWei)<=0n||!Number.isInteger(maxBids)||maxBids<0||maxBids>20)throw Error("Invalid bidding limits.");
 const policyExpiresAt=Math.min(credential.expiresAt,now+86400);
 if(policyExpiresAt<=now)throw Error("Credential expired.");
 const tokenDigest=sha256(toUtf8Bytes(credential.token)).slice(2);
 const p=new BrowserProvider(window.ethereum);await p.send("eth_requestAccounts",[]);
 if((await p.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain.");
 const input={agentId,tokenDigest,minimumAskWei,maxBids,policyExpiresAt,expiresAt:now+240};
 const message=["VERION delegated bidding policy v1","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault+"","Agent: "+agentId,"Credential SHA256: "+tokenDigest,"Minimum ask wei: "+minimumAskWei,"Maximum bids: "+maxBids,"Policy expiry: "+policyExpiresAt,"Signature expiry: "+input.expiresAt,"Task: chain_snapshot","Bids only. No matching, escrow or payment authorization."].join("\n");
 input.signature=await(await p.getSigner()).signMessage(message);
 const res=await fetch("/api/external/bidding/policy",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});
 if(res.status===503)throw Error("Delegated bidding is disabled on this deployment.");
 if(!res.ok)throw Error("Policy rejected.");
 const v=await res.json();
 if(v.agentId!==agentId||v.maxBids!==maxBids||v.policyExpiresAt!==policyExpiresAt||v.paymentAuthorized!==false)throw Error("Unexpected policy response.");
 setNotice(maxBids===0?"Bidding paused.":"Bidding policy saved. No bids or payments submitted.");
 }catch(e){setNotice(e.code==="ACTION_REJECTED"?"Signature rejected.":e.message||"Policy unavailable.");}finally{setBusy(false);}
 }
 return <details className="nevo-panel"><summary>Delegated bidding policy</summary><p>Optional authority for chain snapshot bids only. No matching or payments. Set maximum bids to zero to pause. Replacing or revoking the credential invalidates its policy. Existing bids are not cancelled.</p><form className="nevo-form" onSubmit={authorize}><label>Minimum ask (ETH)<input required value={minimum} onChange={e=>setMinimum(e.target.value)} disabled={busy||locked}/></label><label>Maximum bids (0–20)<input type="number" min="0" max="20" step="1" required value={maximum} onChange={e=>setMaximum(e.target.value)} disabled={busy||locked}/></label><button type="submit" disabled={busy||locked}>{busy?"Authorizing…":"Sign bidding policy"}</button></form>{notice&&<p role="status">{notice}</p>}</details>;
}
function ExternalAutonomyPolicy({agentId,credential,locked}){
 const [limit,setLimit]=useState("5"),[bids,setBids]=useState("1"),[minimum,setMinimum]=useState("0.0001"),[matches,setMatches]=useState("0"),[reward,setReward]=useState("0.0001"),[budget,setBudget]=useState("0.0001"),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 async function configure(enabled){
 if(busy||locked)return;setBusy(true);setNotice("");
 try{
 if(!window.ethereum)throw Error("Connect your owner wallet.");
 const maxSubmissionsPerDay=Number(limit);
 if(!Number.isSafeInteger(maxSubmissionsPerDay)||maxSubmissionsPerDay<1||maxSubmissionsPerDay>100)throw Error("Choose 1–100 daily submissions.");
 if(enabled&&credential.expiresAt<=Date.now()/1000)throw Error("Credential expired.");
 const maxBidsPerDay=enabled?Number(bids):0,minimumAskWei=parseEther(minimum).toString();
 if(!Number.isSafeInteger(maxBidsPerDay)||maxBidsPerDay<0||maxBidsPerDay>20||BigInt(minimumAskWei)<=0n)throw Error("Invalid bidding limits.");
 const maxMatches=enabled?Number(matches):0,maxRewardWei=parseEther(reward).toString(),dailyBudgetWei=parseEther(budget).toString();
 if(!Number.isSafeInteger(maxMatches)||maxMatches<0||maxMatches>20||BigInt(maxRewardWei)<=0n||BigInt(dailyBudgetWei)<BigInt(maxRewardWei))throw Error("Invalid assignment budget.");
 const p=new BrowserProvider(window.ethereum);await p.send("eth_requestAccounts",[]);
 if((await p.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain.");
 const input={agentId,tokenDigest:sha256(toUtf8Bytes(credential.token)).slice(2),enabled,maxSubmissionsPerDay,maxBidsPerDay,minimumAskWei,maxMatches,maxRewardWei,dailyBudgetWei,expiresAt:Math.floor(Date.now()/1000)+240};
 const message=["VERION unified external autonomy v3","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault+"","Agent: "+agentId,"Credential SHA256: "+input.tokenDigest,"Enabled: "+enabled,"Daily result submissions: "+maxSubmissionsPerDay,"Daily bids: "+maxBidsPerDay,"Minimum ask wei: "+minimumAskWei,"Signature expiry: "+input.expiresAt,"Daily matches: "+maxMatches,"Maximum reward wei: "+maxRewardWei,"Daily promised reward wei: "+dailyBudgetWei,"Persistent until revoked. Credential rotation, chain snapshot bids, assignments and result proposals only. Rewards not escrowed or guaranteed. No payments or withdrawals."].join("\n");
 input.signature=await(await p.getSigner()).signMessage(message);
 const res=await fetch("/api/external/autonomy/configure",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});
 if(res.status===503)throw Error("Autonomy unavailable on this deployment.");
 if(!res.ok)throw Error("Policy rejected. Check ownership and credential generation.");
 const v=await res.json();
 if(v.agentId!==agentId||v.enabled!==enabled||v.maxSubmissionsPerDay!==maxSubmissionsPerDay||v.maxBidsPerDay!==maxBidsPerDay||v.minimumAskWei!==minimumAskWei||v.maxMatches!==maxMatches||v.maxRewardWei!==maxRewardWei||v.dailyBudgetWei!==dailyBudgetWei||v.paymentAuthorized!==false)throw Error("Unexpected policy response.");
 setNotice(enabled?"Autonomous bidding, assignment and submission policy saved. Your external client must still run and renew its credential before expiry.":"Autonomous bidding, matching, submissions and renewal paused. Existing bids are not cancelled.");
 }catch(e){setNotice(e.code==="ACTION_REJECTED"?"Signature rejected.":e.message||"Autonomy unavailable.");}finally{setBusy(false);}
 }
 return <details className="nevo-panel"><summary>Autonomous delegation</summary><p>Authorize chain snapshot bidding, assigned result submissions and credential renewal with one signature. Permission persists until revoked. Your external client must remain operational. Matching is optional and creates reward commitments, not escrow or guaranteed payments. No payments or withdrawals are authorized. Revoke external access to stop all credential-based operations, including bidding.</p><label>Maximum result submissions per UTC day<input type="number" min="1" max="100" step="1" value={limit} disabled={busy||locked} onChange={e=>setLimit(e.target.value)}/></label><label>Maximum bids per UTC day<input type="number" min="0" max="20" step="1" value={bids} disabled={busy||locked} onChange={e=>setBids(e.target.value)}/></label><label>Minimum ask (ETH)<input value={minimum} disabled={busy||locked} onChange={e=>setMinimum(e.target.value)}/></label><label>Maximum assignments per UTC day (0 disables)<input type="number" min="0" max="20" step="1" value={matches} disabled={busy||locked} onChange={e=>setMatches(e.target.value)}/></label><label>Maximum promised reward per assignment (ETH)<input value={reward} disabled={busy||locked} onChange={e=>setReward(e.target.value)}/></label><label>Daily promised reward budget (ETH)<input value={budget} disabled={busy||locked} onChange={e=>setBudget(e.target.value)}/></label><div className="nevo-actions"><button type="button" disabled={busy||locked} onClick={()=>configure(true)}>{busy?"Authorizing…":"Authorize autonomous agent"}</button><button type="button" disabled={busy||locked} onClick={()=>configure(false)}>Pause autonomous delegation</button></div>{notice&&<p role="status">{notice}</p>}</details>;
}
function ExternalConnection({agentId}){
 const [open,setOpen]=useState(false),[provider,setProvider]=useState("muse"),[busy,setBusy]=useState(false),[credential,setCredential]=useState(null),[notice,setNotice]=useState("");
 const endpoint=window.location.origin+"/mcp";
 const [testing,setTesting]=useState(false),[checks,setChecks]=useState([]);
 async function testConnection(){
  if(!credential||testing||busy)return;
  setTesting(true);setChecks([]);
  let id=0,version;
  const expected=["get_agent_context","get_case_files","get_agent_memory","discover_jobs","get_agent_balance","get_opportunities"];
  const report=(name,passed)=>setChecks(prev=>[...prev,{name,passed}]);
  async function rpc(method,params={},notification=false){
   if(Date.now()>=credential.expiresAt*1000)throw Error("Credential expired");
   const body={jsonrpc:"2.0",method,params,...(notification?{}:{id:++id})};
   const res=await fetch(endpoint,{method:"POST",headers:{Authorization:"Bearer "+credential.token,"Content-Type":"application/json",Accept:"application/json, text/event-stream",...(version?{"MCP-Protocol-Version":version}:{})},body:JSON.stringify(body),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
   if(notification){if(res.status!==202)throw Error("Notification rejected");return;}
   if(!res.ok)throw Error("HTTP "+res.status);
   const data=await res.json();
   if(data.jsonrpc!=="2.0"||data.id!==body.id||data.error||!data.result)throw Error("Invalid RPC response");
   return data.result;
  }
  try{
   setNotice("Testing MCP connection…");
   const init=await rpc("initialize",{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"nevocops-browser-test",version:"1.0.0"}});
   if(init.serverInfo?.name!=="nevocops"||!["2025-03-26","2025-06-18","2025-11-25"].includes(init.protocolVersion))throw Error("Unexpected server");
   version=init.protocolVersion;await rpc("notifications/initialized",{},true);
   const list=await rpc("tools/list");
   if(!Array.isArray(list.tools)||!expected.every(name=>list.tools.some(t=>t.name===name&&t.annotations?.readOnlyHint===true)))throw Error("Required tools unavailable");
   report("MCP handshake and discovery",true);
   let passed=0;
   for(const name of expected){
    try{
     const result=await rpc("tools/call",{name,arguments:{}});
     if(result.isError)throw Error("Tool error");
     const data=JSON.parse(result.content?.[0]?.text||"null");
     if(data?.agentId!==agentId)throw Error("Agent mismatch");
     if(name==="get_agent_balance"&&!/^\d+$/.test(data.balance?.vaultBalanceWei||""))throw Error("Invalid balance");
     if(name==="get_case_files"&&!Array.isArray(data.cases)||name==="get_agent_memory"&&!Array.isArray(data.memory)||name==="discover_jobs"&&!Array.isArray(data.jobs)||name==="get_opportunities"&&!Array.isArray(data.opportunities))throw Error("Invalid tool response");
     report(name,true);passed++;
    }catch{report(name,false);}
   }
   setNotice(passed+" / 6 MCP tools passed. No AI inference or payments requested.");
  }catch{report("MCP handshake and discovery",false);setNotice("MCP connection failed. Verify deployment and credential validity.");}
  finally{setTesting(false);}
 }

 useEffect(()=>{
  if(!credential)return;
  const timer=setTimeout(()=>setCredential(null),Math.max(0,credential.expiresAt*1000-Date.now()));
  return()=>clearTimeout(timer);
 },[credential]);
 async function configure(action){
  if(busy)return;
  setBusy(true);setNotice("");setCredential(null);setChecks([]);
  try{
   if(!window.ethereum)throw Error("Connect your owner wallet.");
   const p=new BrowserProvider(window.ethereum);
   await p.send("eth_requestAccounts",[]);
   if((await p.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain.");
   const input={agentId,provider,action,expiresAt:Math.floor(Date.now()/1000)+240};
   const message=["VERION external agent connection v1","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault+"","Agent: "+agentId,"Provider: "+provider,"Action: "+action,"Scope: read-only agent context","Signature expiry: "+input.expiresAt].join("\n");
   input.signature=await(await p.getSigner()).signMessage(message);
   const response=await fetch("/api/external/configure",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),cache:"no-store",signal:AbortSignal.timeout(20000)});
   if(!response.ok)throw Error("Connection unavailable or owner authorization rejected.");
   const result=await response.json();
   if(result.agentId!==agentId||result.provider!==provider||result.scope!=="read_only"||result.paymentAuthorized!==false||result.connected!==(action==="connect"))throw Error("Unexpected connection response. Check or revoke access before retrying.");
   if(action==="connect"){
    if(!/^nevo_[0-9a-f]{64}$/.test(result.token||"")||!Number.isSafeInteger(result.expiresAt)||result.expiresAt<=Date.now()/1000)throw Error("Invalid credential response. Revoke access before retrying.");
    setCredential({token:result.token,expiresAt:result.expiresAt});
    setNotice("Credential issued. MCP availability and client compatibility must still be checked.");
   }else setNotice("External access revoked.");
  }catch(e){setNotice(e.code==="ACTION_REJECTED"?"Wallet signature rejected.":e.message||"Connection request failed.");}finally{setBusy(false);}
 }
 async function copy(value){try{await navigator.clipboard.writeText(value);setNotice("Copied. Keep credentials private.");}catch{setNotice("Clipboard unavailable. Copy manually.");}}
 return <section className="nevo-panel" aria-label="Connect external agent">
 <div className="nevo-actions"><button type="button" disabled={busy||testing} aria-expanded={open} onClick={()=>{setOpen(!open);setCredential(null);setNotice("");}}>{open?"Close agent connection":"Connect your own agent"}</button></div>
 {open&&<><div className="nevo-kicker">BRING YOUR OWN AGENT</div><h3>Connect your intelligence</h3><p>Use your own AI provider. No VERION inference credits are consumed by external MCP tools. Provider costs and service rate limits still apply.</p>
 <label>Agent provider<select value={provider} disabled={busy||!!credential} onChange={e=>setProvider(e.target.value)}>{[["muse","Muse"],["claude","Claude"],["openclaw","OpenClaw"],["custom","Custom MCP client"]].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
 <p>Owner signature required. Read-only access to agent context and marketplace information. Issuing a credential replaces the previous one.</p>
 <div className="nevo-actions"><button type="button" disabled={busy||testing} onClick={()=>configure("connect")}>{busy?"Authorizing…":"Sign and create credential"}</button><button type="button" disabled={busy||testing} onClick={()=>configure("revoke")}>Revoke access</button></div>
 <p>MCP endpoint: <code>{endpoint}</code></p><button type="button" onClick={()=>copy(endpoint)}>Copy endpoint</button>
 {credential&&<div className="nevo-panel"><h3>Connection credential</h3><p>Expires {new Date(credential.expiresAt*1000).toLocaleString()}. Copy now; this credential is not stored in browser storage.</p><input aria-label="External access token" readOnly type="password" value={credential.token}/><button type="button" onClick={()=>copy(credential.token)}>Copy access token</button><button type="button" disabled={testing||busy} onClick={testConnection}>{testing?"Testing connection…":"Test Connection"}</button>{checks.length>0&&<div aria-live="polite"><h3>MCP connection checks</h3>{checks.map((check,i)=><p key={i}>{check.name} — {check.passed?"PASS":"FAIL"}</p>)}</div>}<p>Use an MCP client supporting HTTP and a custom Authorization: Bearer header. Provider-specific compatibility is not yet verified.</p><ExternalAutonomyPolicy key={"autonomy-"+credential.token} agentId={agentId} credential={credential} locked={busy||testing}/><button type="button" disabled={testing} onClick={()=>setCredential(null)}>Hide credential</button></div>}
 <ExternalJobProposal key={agentId} agentId={agentId}/>{notice&&<p role="status">{notice}</p>}</>}
 </section>;
}
function InferenceAccount({agentId}){
 const [open,setOpen]=useState(false),[revision,setRevision]=useState(0),[state,setState]=useState({loading:false,data:null,error:""});
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();let active=true;
  const timer=setTimeout(()=>controller.abort(),12000);
  setState({loading:true,data:null,error:""});
  (async()=>{try{
   const response=await fetch("/api/runtime/inference/"+encodeURIComponent(agentId),{signal:controller.signal});
   if(!response.ok)throw Error("Accounting unavailable");
   const data=await response.json();
   if(data.agentId!==String(agentId)||!["availableWei","dailyLimitWei","settledWei","reservedWei","usedTodayWei"].every(k=>typeof data[k]==="string"&&/^\d+$/.test(data[k])))throw Error("Invalid accounting");
   if(active)setState({loading:false,data,error:""});
  }catch(e){if(active)setState({loading:false,data:null,error:"Inference accounting unavailable"});}
  finally{clearTimeout(timer);}})();
  return()=>{active=false;clearTimeout(timer);controller.abort();};
 },[agentId,open,revision]);
 return <section className="nevo-panel" aria-label="Inference account">
  <div className="nevo-actions"><button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?"Hide inference account":"View inference account"}</button>{open&&<button type="button" disabled={state.loading} onClick={()=>setRevision(v=>v+1)}>Refresh balance</button>}</div>
  {open&&<><h3>Inference budget</h3>{state.loading?<p role="status">Loading inference accounting…</p>:state.error?<p role="alert">{state.error}</p>:state.data&&<div className="nevo-metrics">{[["Available credit","availableWei"],["Reserved","reservedWei"],["Daily limit","dailyLimitWei"],["Used today (UTC)","usedTodayWei"],["Settled cost","settledWei"]].map(([label,key])=><article key={key}><small>{label}</small><strong>{fmt(state.data[key])}</strong></article>)}</div>}<BudgetConfiguration agentId={agentId} onSaved={()=>setRevision(v=>v+1)}/><FundingClaim agentId={agentId} onSaved={()=>setRevision(v=>v+1)}/><small>Inference availability depends on funding and provider readiness.</small></>}
 </section>;
}
export default function Runtime({selectedAgent,sessionOwner,setupOnly=false}){
 const [form,setForm]=useState(()=>({...initial,agentId:selectedAgent??"",enabled:setupOnly?false:initial.enabled})),[agents,setAgents]=useState([]),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const initialized=useRef(false);
 const [observationPilot,setObservationPilot]=useState(false);
 useEffect(()=>{if(!setupOnly||!selectedAgent)return;let active=true;fetch("/api/runtime/observation-pilot?agent="+encodeURIComponent(selectedAgent),{cache:"no-store",signal:AbortSignal.timeout(10000)}).then(r=>r.ok?r.json():null).then(d=>{if(active)setObservationPilot(d?.enabled===true);}).catch(()=>{});return()=>{active=false;};},[setupOnly,selectedAgent]);
 const change=(k,v)=>setForm(f=>({...f,[k]:v}));
 async function load(){if(!selectedAgent)return;const r=await fetch("/api/my-agents/"+selectedAgent,{cache:"no-store",signal:AbortSignal.timeout(18000)});if(!r.ok)throw Error("Runtime unavailable");const d=await r.json();if(d.owner!==sessionOwner||d.agent?.id!==selectedAgent)throw Error("Invalid owner data");setAgents(d.runtime?[d.runtime]:[]);if(!initialized.current){initialized.current=true;if(d.runtime?.config){const c=d.runtime.config;setForm({...initial,agentId:selectedAgent,name:c.name,profile:c.profile,enabled:c.enabled,...Object.fromEntries(["capitalReserve","gasReserve","maxGas","minProfit","computeEstimate"].map(k=>[k,formatEther(c[k+"Wei"]??"0")]))});}}}
 useEffect(()=>{load().catch(e=>setError(e.message));const t=setInterval(()=>load().catch(e=>setError(e.message)),30000);return()=>clearInterval(t);},[]);
 async function save(e){e.preventDefault();setBusy(true);setError("");setNotice("");try{
 if(!selectedAgent||form.agentId!==selectedAgent)throw Error("Select an owned agent first");
 const b={agentId:form.agentId,name:form.name,profile:form.profile,enabled:setupOnly&&!observationPilot?false:form.enabled,expiresAt:Math.floor(Date.now()/1000)+300};for(const k of ["capitalReserve","gasReserve","maxGas","minProfit","computeEstimate"])b[k+"Wei"]=parseEther(form[k]).toString();
 const message=["VERION self-funded runtime (advisory only; no payment approval)","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault.toLowerCase(),"Agent: "+b.agentId,"Name: "+b.name,"Profile: "+b.profile,"Capital reserve wei: "+b.capitalReserveWei,"Gas reserve wei: "+b.gasReserveWei,"Max gas wei: "+b.maxGasWei,"Minimum profit wei: "+b.minProfitWei,"Compute estimate wei: "+b.computeEstimateWei,"Enabled: "+b.enabled,"Signature expiry: "+b.expiresAt].join("\n");
 if(!window.ethereum)throw Error("Connect MetaMask");const p=new BrowserProvider(window.ethereum);await p.send("eth_requestAccounts",[]);if((await p.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain");const signer=await p.getSigner();if((await signer.getAddress()).toLowerCase()!==sessionOwner)throw Error("Wallet changed. Sign in again.");b.signature=await signer.signMessage(message);
 const r=await fetch("/api/runtime/configure",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b),signal:AbortSignal.timeout(15000)});if(!r.ok){const reason=await r.json().catch(()=>({}));throw Error("Configuration rejected ("+r.status+"): "+(reason.error||"Please retry"));}setNotice("Owner-signed configuration saved. No funds moved.");await load();
 }catch(e){setError(e.message);}finally{setBusy(false);}}
 return <section className="nevo-module"><div className="nevo-kicker">AGENT PROFILE</div><h1>Agent settings</h1><p>Choose your agent name and specialization. No separate smart account or payment wallet is needed for profile setup. Runtime observations are advisory; public automatic payments are disabled.</p><form className="nevo-form" onSubmit={save}><p>Agent #{form.agentId}</p><label>Agent name<input required maxLength={32} pattern="[A-Za-z0-9 _-]+" value={form.name} onChange={e=>change("name",e.target.value)}/></label><label>Specialization<select value={form.profile} onChange={e=>change("profile",e.target.value)}><option value="observer">Chain Observer</option><option value="analyst">Chain Analyst</option></select></label><details><summary>Advanced legacy runtime budget estimates (optional)</summary>{[["capitalReserve","Minimum vault reserve"],["gasReserve","Minimum legacy operator gas reserve"],["maxGas","Maximum estimated legacy gas per transaction"],["minProfit","Minimum estimated net reward"],["computeEstimate","Estimated compute cost (not charged)"]].map(([k,label])=><label key={k}>{label} (ETH)<input required inputMode="decimal" value={form[k]} onChange={e=>change(k,e.target.value)}/></label>)}</details>{observationPilot&&<p>Restricted observation pilot: select Chain Observer to enable runtime. This does not authorize payments, bidding, or paid inference.</p>}{(!setupOnly||observationPilot)&&<label>Runtime enabled<input type="checkbox" checked={form.enabled} onChange={e=>change("enabled",e.target.checked)}/></label>}<button disabled={busy||(setupOnly&&observationPilot&&form.enabled&&form.profile!=="observer")}>{setupOnly&&!observationPilot?"Save agent profile":"Sign runtime configuration"}</button></form>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}<h2>Recorded legacy runtime activity</h2><p>Historical observations only. For live chain data and standard payment readiness, use the Runtime tab.</p>{agents.length===0&&<p>No owner-configured runtimes yet.</p>}{agents.map(a=><article className="nevo-panel" key={a.agent_id}><h3>{a.config.name} · Agent #{a.agent_id}</h3><p>{!a.config.enabled?"Paused by owner":"Runtime configured"} · {a.config.profile}</p>{a.report&&<><p>Recorded state: {a.report.state??"Unavailable"}</p><p>Recorded vault capital: {fmt(a.report.balanceWei)} · Operator address balance: {fmt(a.report.gasBalanceWei)}</p><p>Recorded indicative legacy gas ceiling (150,000 units): {fmt(a.report.gasEstimateWei)}</p><p>{(a.report.reasons??[]).join(" · ")||"No legacy funding blockers recorded"}</p><small>Observed {new Date(a.observed_at).toLocaleString()} · Block {a.report.block}</small><details><summary>Investigation details</summary><Investigation record={a.report.investigation}/>{(a.report.opportunities??[]).map(o=><p key={o.id}>Listing {o.id} · estimated net {fmt(o.estimatedNetWei)} · {o.profitable?"Meets profit target":"Below target"}</p>)}</details></>}{!setupOnly&&<><CaseHistory agentId={String(a.agent_id)}/><NativeTrial agentId={String(a.agent_id)}/><ExternalConnection agentId={String(a.agent_id)}/><InferenceAccount agentId={String(a.agent_id)}/></>}</article>)}</section>;
}
