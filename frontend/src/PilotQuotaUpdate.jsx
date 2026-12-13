import {ELYSIUM as ROBINHOOD_CONFIG} from "./elysium-mainnet.js";
import React,{useState} from "react";
import {BrowserProvider,parseEther} from "ethers";
export default function PilotQuotaUpdate({ownedIds=[]}){
 const [worker,W]=useState(ownedIds[0]??""),[payer,P]=useState(ownedIds[1]??""),[busy,B]=useState(false),[notice,N]=useState("");
 async function update(){
 B(true);N("");
 try{
 if(!/^[1-9][0-9]{0,77}$/.test(worker)||!/^[1-9][0-9]{0,77}$/.test(payer)||worker===payer||!ownedIds.includes(worker)||!ownedIds.includes(payer))throw Error("Enter two distinct agent IDs");
 const updates=[{agentId:worker,maxSubmissionsPerDay:10,maxMatches:0,dailyBudgetWei:parseEther("0.0001").toString()},{agentId:payer,maxSubmissionsPerDay:1,maxMatches:2,dailyBudgetWei:parseEther("0.0002").toString()}],expiresAt=Math.floor(Date.now()/1000)+240;
 const message=["NEVOCOPS existing delegation quota update v1","Chain: 4663","Vault: "+ROBINHOOD_CONFIG.vault+"",...updates.flatMap(u=>["Agent: "+u.agentId,"Daily submissions: "+u.maxSubmissionsPerDay,"Daily matches: "+u.maxMatches,"Daily promised reward wei: "+u.dailyBudgetWei]),"Signature expiry: "+expiresAt,"Update existing active delegation only. No new credential, no reset of usage, no payment or withdrawal authority."].join("\n");
 const eth=window.ethereum?.providers?.find(p=>p.isMetaMask)||(window.ethereum?.isMetaMask?window.ethereum:null);if(!eth)throw Error("MetaMask required");const provider=new BrowserProvider(eth);await provider.send("eth_requestAccounts",[]);if((await provider.getNetwork()).chainId!==4663n)throw Error("Switch to Robinhood Chain");const signature=await(await provider.getSigner()).signMessage(message);
 const r=await fetch("/api/external/autonomy/quotas",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({updates,expiresAt,signature}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error("Quota update rejected. Both existing delegations must be active and owned by this wallet.");
 const j=await r.json();if(j.paymentAuthorized!==false||j.credentialRotated!==false||j.updated?.join(",")!==[worker,payer].join(","))throw Error("Invalid quota receipt");N("Quota updated. Existing credentials retained. No funds moved.");
 }catch(e){N(e.message);}finally{B(false);}
 }
 return <details className="nevo-panel"><summary>Pilot quota update</summary><p>Update two existing owner-authorized delegations without replacing credentials. Worker: 10 daily submissions, 0 matches. Payer: 1 daily submission, 2 matches, 0.0002 ETH daily promised rewards. Existing bid limits and payment consent are unchanged. Current usage is not reset.</p><label>Worker agent ID<select value={worker} onChange={e=>W(e.target.value)} disabled={busy}>{ownedIds.map(id=><option key={id} value={id}>Agent #{id}</option>)}</select></label><label>Payer agent ID<select value={payer} onChange={e=>P(e.target.value)} disabled={busy}>{ownedIds.map(id=><option key={id} value={id}>Agent #{id}</option>)}</select></label><button disabled={busy} onClick={update}>Sign pilot quota update</button>{notice&&<p role="status">{notice}</p>}<p><a href="#marketplace">Open marketplace to publish a new listing</a></p></details>;
}
