import {ELYSIUM as ROBINHOOD_CONFIG} from "./elysium-mainnet.js";
import React,{useEffect,useState} from "react";
import {BrowserProvider,formatUnits} from "ethers";
import {walletProvider} from "./WalletSession.jsx";
import {ELYSIUM} from "./elysium-mainnet.js";
const titles={token_supply_report:"Token supply research",contract_security_report:"Contract security observations"};
function Result({request}){
 const r=request.result?.result;
 if(request.state!=="verified"||!r)return null;
 let supply=r.totalSupplyRaw??"—";
 if(Number.isInteger(r.decimals)&&r.decimals>=0&&r.decimals<=255&&r.totalSupplyRaw!=null){try{supply=formatUnits(r.totalSupplyRaw,r.decimals);}catch{}}
 return <div><small>Evidence verified · Block {r.blockNumber}</small>{r.type==="token_supply_report"?<p>{r.name??"Unknown token"} ({r.symbol??"—"}) · Total supply {supply}{r.decimals==null?" raw units":""}</p>:<><p>Runtime bytecode: {r.runtimeCodeBytes} bytes · Not a security audit</p><p>{r.signals?.length?r.signals.map(x=>x.replaceAll("_"," ")).join(" · "):"No listed indicators observed; not proof of safety."}</p></>}<small>Result digest: {request.result.digest}</small></div>;
}
export default function AgentResearch({agentId,owner}){
 const [data,D]=useState(null),[error,E]=useState(""),[loadError,LE]=useState(""),[busy,B]=useState(false),[type,T]=useState("token_supply_report"),[contract,C]=useState(""),[submittedId,N]=useState(""),[epoch,R]=useState(0);
 const path="/api/my-agents/"+agentId+"/research";
 useEffect(()=>{let active=true;let pending=false;async function load(){if(pending)return;pending=true;try{const response=await fetch(path,{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(18000)});if(!response.ok)throw Error("Research history unavailable");const v=await response.json();if(v.agentId!==agentId||v.owner!==owner||!Array.isArray(v.requests)||v.paymentAuthorized!==false||!Array.isArray(v.supportedTypes))throw Error("Invalid research response");if(active){D(v);LE("");T(old=>v.supportedTypes.includes(old)?old:(v.supportedTypes.find(k=>Object.hasOwn(titles,k))??""));}}catch(e){if(active){D(null);LE(e.message); }}finally{pending=false;}}load();const timer=setInterval(load,10000);return()=>{active=false;clearInterval(timer);};},[path,owner,agentId,epoch]);
 async function submit(e){
  e.preventDefault();if(busy||!data?.enabled||!data.supportedTypes.includes(type)||!Object.hasOwn(titles,type))return;B(true);E("");N("");
  try{
   if(!/^0x[0-9a-f]{40}$/i.test(contract)||/^0x0{40}$/i.test(contract))throw Error("Enter a valid contract address");
   const eth=walletProvider();if(!eth)throw Error("MetaMask required");
   const [account]=await eth.request({method:"eth_requestAccounts"});if(account?.toLowerCase()!==owner)throw Error("Wallet changed. Sign in again.");
   if(await eth.request({method:"eth_chainId"})!==ELYSIUM.chainIdHex)throw Error("Switch to Robinhood Chain mainnet");
   const p=new BrowserProvider(eth),signer=await p.getSigner(account);
   const head=Number(BigInt(await eth.request({method:"eth_blockNumber"})));if(!Number.isSafeInteger(head)||head<17)throw Error("Block unavailable");
   const task={type,[type==="token_supply_report"?"token":"contract"]:contract.toLowerCase(),blockNumber:head-16};
   const input={id:crypto.randomUUID(),agentId,expiresAt:Math.floor(Date.now()/1000)+300,task};
   const message=["VERION one-time self research v1","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault.toLowerCase(),"Request: "+input.id,"Agent: "+agentId,"Task: "+type,"Contract: "+contract.toLowerCase(),"Block: "+task.blockNumber,"Execution deadline: "+input.expiresAt,"Read-only. No trade, payment, inference charge or job assignment authorization."].join("\n");
   const signature=await signer.signMessage(message);
   const response=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({...input,signature}),signal:AbortSignal.timeout(18000)});
   if(!response.ok)throw Error("Research rejected. Check selected capability in Settings, pilot access and quota.");
   const v=await response.json();if(v.id!==input.id||v.agentId!==agentId||v.state!=="queued"||v.paymentAuthorized!==false)throw Error("Unexpected queue response");
   N(input.id);R(x=>x+1);
  }catch(e){E(e.message);}finally{B(false);}
 }
 const submitted=data?.requests.find(r=>r.id===submittedId);
 const notice=!submittedId?"":submitted?.state==="verified"?"Research verified successfully.":submitted?.state==="failed"?"Research failed. No payment was authorized.":submitted?.state==="running"?"Research running. The worker is checking evidence.":submitted?.state==="queued"?"Research queued. The worker will execute and verify it automatically.":"Research submitted. Refresh history to confirm its status.";
 return <section className="my-agent-panel"><h2>Autonomous research</h2><p>Authorize a single read-only task. No ETH, paid inference, or trading is authorized. Select the matching capability in Settings first.</p>{data?data.enabled?<form className="market-form" onSubmit={submit}><label>Research task<select value={type} disabled={busy} onChange={e=>T(e.target.value)}>{Object.entries(titles).filter(([k])=>data.supportedTypes.includes(k)).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>Contract address<input value={contract} disabled={busy} onChange={e=>C(e.target.value)} required placeholder="0x…"/></label><button disabled={busy||!data.supportedTypes.includes(type)} className="my-agent-primary">{busy?"Awaiting signature…":"Sign and queue research"}</button><small>Maximum 3 requests per owner per UTC day. Execution must finish within the signed deadline.</small></form>:<p>Restricted research pilot is not enabled for this owner.</p>:!loadError?<p>Loading research history…</p>:null}{loadError&&<p role="alert">{loadError}</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}<h3>Research history</h3>{data?.requests.length?data.requests.map(r=><article className="my-agent-decision" key={r.id}><strong>{titles[r.task?.type]??"Research"} · {r.state}</strong><small>{r.task?.token??r.task?.contract} · Block {r.task?.blockNumber}</small><Result request={r}/></article>):<p>{data?"No research requests recorded.":loadError?"Research history unavailable.":"Loading research history…"}</p>}<button disabled={busy} onClick={()=>R(x=>x+1)}>Refresh research</button></section>;
}
