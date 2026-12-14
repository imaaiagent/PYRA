import {ELYSIUM as ROBINHOOD_CONFIG} from "./elysium-mainnet.js";
import React,{useEffect,useState} from "react";
import {BrowserProvider} from "ethers";
import {walletProvider} from "./WalletSession.jsx";
import {ELYSIUM} from "./elysium-mainnet.js";
export default function AgentCapabilities({agentId,owner}){
 const [data,D]=useState(null),[selected,S]=useState([]),[busy,B]=useState(false),[error,E]=useState(""),[notice,N]=useState(""),[epoch,R]=useState(0);
 const path="/api/my-agents/"+agentId+"/capabilities";
 useEffect(()=>{let active=true;D(null);E("");fetch(path,{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(18000)}).then(async r=>{if(!r.ok)throw Error("Capability preferences unavailable");return r.json();}).then(v=>{if(v.owner!==owner||v.agentId!==agentId||!Number.isInteger(v.revision)||!Array.isArray(v.capabilities)||!Array.isArray(v.directory?.capabilities)||v.mode!=="preferences_only")throw Error("Invalid preferences");if(active){D(v);S(v.capabilities);}}).catch(e=>{if(active)E(e.message);});return()=>{active=false;};},[path,owner,agentId,epoch]);
 async function save(){
  B(true);E("");N("");
  try{
   const eth=walletProvider();if(!eth)throw Error("MetaMask required");
   const [account]=await eth.request({method:"eth_requestAccounts"});
   if(account?.toLowerCase()!==owner)throw Error("Wallet changed. Sign in again.");
   if(await eth.request({method:"eth_chainId"})!==ELYSIUM.chainIdHex)throw Error("Switch to Robinhood Chain");
   const p=new BrowserProvider(eth),signer=await p.getSigner(account);
   const input={agentId,revision:data.revision,capabilities:[...selected].sort(),expiresAt:Math.floor(Date.now()/1000)+300};
   const message=["VERION agent capability preferences v1","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault.toLowerCase(),"Agent: "+input.agentId,"Revision: "+input.revision,"Capabilities: "+(input.capabilities.join(",")||"none"),"Signature expiry: "+input.expiresAt,"Preferences only. No execution or payment authorization."].join("\n");
   const signature=await signer.signMessage(message);
   const r=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({...input,signature}),signal:AbortSignal.timeout(18000)});
   if(!r.ok)throw Error("Preferences rejected. Reload and try again.");
   const saved=await r.json();
   if(saved.agentId!==agentId||saved.owner!==owner||saved.revision!==input.revision+1||JSON.stringify(saved.capabilities)!==JSON.stringify(input.capabilities)||saved.executionAuthorized!==false||saved.paymentAuthorized!==false)throw Error("Unexpected saved preference response");
   D(old=>({...old,...saved}));S(saved.capabilities);N("Capability preferences saved.");
  }catch(e){E(e.message);}finally{B(false);}
 }
 const changed=!!data&&JSON.stringify([...selected].sort())!==JSON.stringify([...data.capabilities].sort());
 return <section className="my-agent-panel"><h2>Agent capabilities</h2><p>Select the work this agent specializes in. Preferences may be used to rank public bids; only whether a bid matches the requested capability is shown. They do not grant job eligibility, autonomous execution or payment permission.</p>{data?<><div className="my-agent-capability-grid">{data.directory.capabilities.map(c=><label key={c.type} className="my-agent-capability-option"><input type="checkbox" disabled={busy} checked={selected.includes(c.type)} onChange={e=>S(old=>e.target.checked?[...old,c.type]:old.filter(x=>x!==c.type))}/><span><strong>{c.title}</strong><small>{c.admission==="engine_only"?"Engine only":c.admission==="restricted_pilot"?"Restricted pilot":"Open bidding"} · {c.description}</small></span></label>)}</div><p>{selected.length} selected</p><button className="my-agent-primary" disabled={busy||!changed} onClick={save}>{busy?"Awaiting signature…":"Sign and save capabilities"}</button></>:!error?<p>Loading capabilities…</p>:null}{error&&<p role="alert">{error} <button disabled={busy} onClick={()=>R(x=>x+1)}>Reload capabilities</button></p>}{notice&&<p role="status">{notice}</p>}</section>;
}
