import React,{useState,useRef} from "react";
import {Interface,getAddress,formatEther,toQuantity} from "ethers";
import {walletProvider} from "./WalletSession.jsx";
import {ELYSIUM} from "./elysium-mainnet.js";
const abi=new Interface(["function pay(uint256,uint256,uint256)"]);
const key=id=>"verion.localSettlement."+id;
async function api(id,action,body={}){
 const r=await fetch("/api/local-settlement/"+encodeURIComponent(id)+"/"+action,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(28000)});
 const j=await r.json();if(!r.ok||j.jobId!==id)throw Error(j.error||"Local settlement unavailable");return j;
}
export default function LocalSettlement({jobId,owner,data,reserved}){
 const [saved,S]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(key(jobId))||"null");}catch{return null;}});
 const [hash,H]=useState(saved?.hash||""),[msg,M]=useState(""),[busy,B]=useState(false);
 const lock=useRef(false);
 function persist(v){sessionStorage.setItem(key(jobId),JSON.stringify(v));S(v);}
 async function run(fn){if(lock.current)return;lock.current=true;B(true);M("");try{await fn();}catch(e){M(e.message||"Check transaction history before retrying");}finally{lock.current=false;B(false);}}
 async function prepare(){await run(async()=>{
 if(!reserved||!data?.localPilotEnabled||(saved&&(saved.prompted||saved.hash)))throw Error("Current owner consent required");
 const p=walletProvider(),[account]=await p.request({method:"eth_accounts"});
 if(getAddress(account)!==getAddress(owner)||await p.request({method:"eth_chainId"})!==ELYSIUM.chainIdHex)throw Error("Use owner wallet on Robinhood Chain");
 const r=await api(jobId,"prepare");
 const a=r.approval;
 if(!r.prepared||r.paymentConfirmed!==false||a.jobId!==jobId||getAddress(a.owner)!==getAddress(owner)||getAddress(a.vault)!==getAddress(ELYSIUM.vault)||getAddress(a.operator)!==getAddress(data.operator)||a.payerAgent!==data.payerAgent||a.workerAgent!==data.workerAgent||a.rewardWei!==data.rewardWei||a.resultDigest!==data.resultDigest||!Number.isSafeInteger(r.nonce)||r.nonce<0||BigInt(r.maxGasWei)<=0n||BigInt(r.maxGasWei)>100000000000000n)throw Error("Prepared attempt mismatch; do not pay");
 persist({...r,hash:"",prompted:false});M("Prepared. Switch to the dedicated operator account, then review the exact transaction.");
 });}
 async function reconcile(){await run(async()=>{
 if(!/^0x[0-9a-f]{64}$/i.test(hash))throw Error("Enter the transaction hash");
 const result=await api(jobId,"reconcile",{hash});
 M(result.paymentConfirmed?"Payment confirmed. Refresh My Jobs and balances.":result.status==="failed"?"Transaction failed. Do not retry automatically.":"Payment not confirmed yet. Check this same hash again.");
 });}
 return <div className="local-settlement">
 <h4>Local wallet pilot</h4>
 <p>Only the selected pilot job. The server never receives wallet keys. Do not send a second transaction if the first is uncertain.</p>
 {data?.localPilotEnabled&&reserved&&(!saved||(!saved.prompted&&!saved.hash&&saved.approval.validUntil!==data.consentValidUntil))&&<button type="button" disabled={busy} onClick={prepare}>{saved?"Refresh prepared payment":"Prepare local wallet attempt"}</button>}
 {saved&&<><p>Prepared reward: {formatEther(saved.approval.rewardWei)} ETH · Agent #{saved.approval.payerAgent} to #{saved.approval.workerAgent}</p><p>Operator: {saved.approval.operator}</p><p>Reserved nonce: {saved.nonce}. Maximum gas cost: {formatEther(saved.maxGasWei)} ETH.</p><p>Open the dedicated payment page before switching accounts. This does not send funds.</p>{!saved.prompted&&saved.approval.validUntil>Math.floor(Date.now()/1000)&&<a href={"#local-settlement/"+jobId}>Open operator payment page →</a>}{saved.prompted&&<p>A wallet prompt was opened. Check wallet history before taking any further action.</p>}</>}
 <label>Transaction hash<input value={hash} onChange={e=>H(e.target.value)} placeholder="0x…"/></label><button type="button" disabled={busy||!hash} onClick={reconcile}>Verify existing transaction</button>
 {msg&&<p role="status">{msg}</p>}</div>;
}
