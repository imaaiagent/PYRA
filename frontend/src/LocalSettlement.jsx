import React,{useState,useRef,useEffect} from "react";
import {existingPaymentHash,shouldCheckAgain,RECONCILE_DELAY_MS} from "./local-reconciliation.js";
import {Interface,getAddress,formatEther,toQuantity} from "ethers";
import {walletProvider} from "./WalletSession.jsx";
import {ELYSIUM} from "./elysium-mainnet.js";
const abi=new Interface(["function pay(uint256,uint256,uint256)"]);
const key=id=>"verion.localSettlement."+id;
async function api(id,action,body={}){
 const r=await fetch("/api/local-settlement/"+encodeURIComponent(id)+"/"+action,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(28000)});
 const j=await r.json();if(!r.ok||j.jobId!==id)throw Error(j.error||"Local settlement unavailable");return j;
}
export default function LocalSettlement({jobId,owner,data,reserved,recoveryApproved=false,onResult}){
 const [saved,S]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(key(jobId))||"null");}catch{return null;}});
 const [hash,H]=useState(saved?.hash||""),[msg,M]=useState(""),[busy,B]=useState(false),[verified,V]=useState(false);
 const lock=useRef(false);
 function persist(v){sessionStorage.setItem(key(jobId),JSON.stringify(v));S(v);}
 async function run(fn){if(lock.current)return;lock.current=true;B(true);M("");try{return await fn();}catch(e){M(e.message||"Check transaction history before retrying");}finally{lock.current=false;B(false);}}
 async function prepare(){await run(async()=>{
 const recovering=Boolean(recoveryApproved&&saved?.prompted&&saved?.hash&&!saved?.previousHash);
 if(!reserved||!data?.localPilotEnabled||(saved&&(saved.prompted||saved.hash)&&!recovering))throw Error("Current owner consent required");
 const p=walletProvider(),[account]=await p.request({method:"eth_accounts"});
 if(getAddress(account)!==getAddress(owner)||await p.request({method:"eth_chainId"})!==ELYSIUM.chainIdHex)throw Error("Use owner wallet on Robinhood Chain");
 const r=await api(jobId,"prepare");
 const a=r.approval;
 if(!r.prepared||r.paymentConfirmed!==false||a.jobId!==jobId||getAddress(a.owner)!==getAddress(owner)||getAddress(a.vault)!==getAddress(ELYSIUM.vault)||getAddress(a.operator)!==getAddress(data.operator)||a.payerAgent!==data.payerAgent||a.workerAgent!==data.workerAgent||a.rewardWei!==data.rewardWei||a.resultDigest!==data.resultDigest||!Number.isSafeInteger(r.nonce)||r.nonce<0||BigInt(r.maxGasWei)<=0n||BigInt(r.maxGasWei)>100000000000000n)throw Error("Prepared attempt mismatch; do not pay");
 if(recovering&&(r.previousHash!==saved.hash.toLowerCase()||r.nonce!==saved.nonce||String(r.maxGasWei)!==String(saved.maxGasWei)||["jobId","owner","operator","vault","payerAgent","workerAgent","rewardWei","resultDigest"].some(k=>a[k]!==saved.approval[k])))throw Error("Recovery binding mismatch; do not pay");
 persist({...r,hash:"",prompted:false,...(r.previousHash?{previousHash:r.previousHash}:saved?.previousHash?{previousHash:saved.previousHash}:{})});H("");M("Prepared. Switch to the dedicated operator account, then review the exact transaction.");
 });}
 async function reconcile(target=hash){return run(async()=>{
 if(!/^0x[0-9a-f]{64}$/i.test(target))throw Error("Enter the transaction hash");
 const result=await api(jobId,"reconcile",{hash:target});onResult?.(result);
 if(result.paymentConfirmed)V(true);
 M(result.paymentConfirmed?"Payment confirmed. Refresh My Jobs and balances.":result.status==="failed"?"Transaction failed. Do not retry automatically.":result.status==="not_found"?"Transaction not found on this RPC. Do not resend.":result.status==="nonce_consumed"?"Operator nonce already consumed. Recovery review required.":result.status==="nonce_pending"?"Operator nonce is pending. Do not resend.":result.status==="receipt_only"?"Receipt found but full transaction unavailable. Recovery review required.":"Payment not confirmed yet. Check this same hash again.");
 return result;
 });}
 const automaticHash=existingPaymentHash(saved,jobId,owner);
 useEffect(()=>{if(!automaticHash)return;let active=true,timer,checks=0;async function verify(){if(!active)return;if(lock.current){timer=setTimeout(verify,RECONCILE_DELAY_MS);return;}checks++;const result=await reconcile(automaticHash);if(active&&shouldCheckAgain(result,checks))timer=setTimeout(verify,RECONCILE_DELAY_MS);}timer=setTimeout(verify,0);return()=>{active=false;clearTimeout(timer);};},[jobId,owner,automaticHash]);
 if(verified)return <div className="settlement-notice" role="status">Payment confirmed. Job and balances will refresh automatically.</div>;
 return <div className="local-settlement">
 {data?.localPilotEnabled&&reserved&&(!saved||(recoveryApproved&&saved.prompted&&saved.hash&&!saved.previousHash)||(!saved.prompted&&!saved.hash&&saved.approval.validUntil!==data.consentValidUntil))&&<button className="settlement-action primary" type="button" disabled={busy} onClick={prepare}>{recoveryApproved&&saved?.hash?"Prepare same-nonce recovery":saved?"Refresh payment approval":"Prepare payment"}</button>}
 {saved&&!saved.prompted&&saved.approval.validUntil>Math.floor(Date.now()/1000)&&<a className="settlement-action primary" href={"#local-settlement/"+jobId}>Review payment →</a>}
 {saved?.hash?<><div className="settlement-notice">Transaction submitted. Checking the existing payment automatically; do not send again.</div><button className="settlement-action primary" type="button" disabled={busy||!hash} onClick={()=>reconcile()}>{busy?"Verifying…":"Verify payment"}</button></>:saved?.prompted?<div className="settlement-notice">Check your wallet activity before taking further action.</div>:null}
 {msg&&<p className="settlement-notice" role="status">{msg}</p>}
 <details className="settlement-technical"><summary>Payment recovery &amp; details</summary>{saved&&<dl><dt>Operator</dt><dd>{saved.approval.operator}</dd><dt>Nonce</dt><dd>{saved.nonce}</dd><dt>Maximum gas cost</dt><dd>{formatEther(saved.maxGasWei)} ETH</dd>{saved.previousHash&&<><dt>Previous transaction</dt><dd>{saved.previousHash}</dd></>}</dl>}<label>Existing transaction hash<input className="settlement-hash" value={hash} onChange={e=>H(e.target.value)} placeholder="0x…"/></label>{(!saved?.hash||saved.previousHash)&&<button className="settlement-action" type="button" disabled={busy||!hash} onClick={()=>reconcile()}>Verify existing payment</button>}<p>Internal pilot only. Never submit a second payment if the first is uncertain.</p></details>
 </div>;
}
