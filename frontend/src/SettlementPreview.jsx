import LocalSettlement from "./LocalSettlement.jsx";
import React,{useState} from "react";
import {formatEther,BrowserProvider,getAddress} from "ethers";
import {walletProvider,useWalletSession} from "./WalletSession.jsx";
import {ELYSIUM} from "./elysium-mainnet.js";
import {nativeApprovalMessage} from "./nativeApprovalMessage.js";
const labels={job_not_unpaid_pending:"Job is no longer awaiting payment",participants_or_market_binding:"Marketplace or participant eligibility failed",reward_outside_pilot_limit:"Reward exceeds pilot limit",insufficient_vault_balance:"Insufficient vault balance",dedicated_operator_required:"Dedicated payment operator required",onchain_max_payment:"On-chain payment limit is too low",daily_budget:"On-chain or pilot daily budget exceeded",database_daily_budget:"Daily payment count or budget exceeded",native_evidence_required:"Recorded native evidence required",evidence_or_confirmations:"Evidence or confirmations insufficient",evidence_recheck_failed:"Could not reverify canonical evidence"};
export default function SettlementPreview({jobId}){
 const [data,D]=useState(null),[busy,B]=useState(false),[error,E]=useState(""),[reserved,R]=useState(false);
 const {address}=useWalletSession();
 async function check(){if(busy)return;B(true);D(null);E("");R(false);try{const r=await fetch("/api/settlement-preview/"+encodeURIComponent(jobId),{cache:"no-store",signal:AbortSignal.timeout(15000)}),j=await r.json();if(!r.ok||j.jobId!==jobId||j.mode!=="read_only_preflight"||j.paymentAuthorized!==false||j.paymentExecutionEnabled!==false||!Array.isArray(j.blockers))throw Error("Settlement checks unavailable");D(j);R(Number.isSafeInteger(j.consentValidUntil)&&j.consentValidUntil>Math.floor(Date.now()/1000));}catch(e){E(e.message);}finally{B(false);}}
 async function authorize(){
 if(busy||reserved||!(data?.checksPassed||data?.localRenewalAvailable)||!data.reservationEnabled)return;
 B(true);E("");
 try{
 const eth=walletProvider();if(!eth||!address)throw Error("Sign in with the owner wallet");
 const [account]=await eth.request({method:"eth_accounts"});
 if(!account||getAddress(account)!==getAddress(address)||getAddress(data.owner)!==getAddress(account)||await eth.request({method:"eth_chainId"})!==ELYSIUM.chainIdHex)throw Error("Connect the payer owner on Robinhood Chain");
 const approval={jobId,payerAgent:data.payerAgent,workerAgent:data.workerAgent,rewardWei:data.rewardWei,resultDigest:data.resultDigest,owner:getAddress(account),operator:getAddress(data.operator),vault:getAddress(ELYSIUM.vault),validUntil:Math.floor(Date.now()/1000)+600};
 const signer=await new BrowserProvider(eth).getSigner(account);
 const signature=await signer.signMessage(nativeApprovalMessage(approval));
 const [latest]=await eth.request({method:"eth_accounts"});
 if(!latest||getAddress(latest)!==approval.owner||await eth.request({method:"eth_chainId"})!==ELYSIUM.chainIdHex)throw Error("Wallet or chain changed");
 const response=await fetch("/api/settlement-reservation/"+encodeURIComponent(jobId),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({approval,signature}),signal:AbortSignal.timeout(25000)});
 const result=await response.json();
 if(!response.ok||result.jobId!==jobId||result.reserved!==true||result.paymentAuthorized!==false||result.paymentExecutionEnabled!==false)throw Error(result.error||"Reservation unavailable; check before retrying");
 R(true);D(old=>({...old,consentValidUntil:approval.validUntil}));
 }catch(e){E(e.message);}finally{B(false);}
 }
 return <details><summary>Settlement readiness</summary><p>Read-only checks. Does not approve or send payment.</p><button type="button" disabled={busy} onClick={check}>{busy?"Checking…":"Check readiness"}</button>{error&&<p role="alert">{error}</p>}{data&&<section aria-live="polite"><strong>{data.localAttemptState==="local_prepared"?"Payment prepared — not sent":data.checksPassed?"Preflight checks passed — payment disabled":"Settlement prerequisites outstanding"}</strong><p>Proposed reward: {formatEther(data.rewardWei)} ETH</p><p>Evidence: {data.evidenceVerified?"Reverified":"Not confirmed"} · {data.confirmations} confirmations</p>{data.blockers.length>0&&<ul>{data.blockers.filter(k=>!(k==="job_not_unpaid_pending"&&data.localAttemptState==="local_prepared")).map(k=><li key={k}>{labels[k]??k}</li>)}</ul>}<p>Payment execution remains disabled in this interface. A successful check is not payment authorization.</p>{(data.checksPassed||data.localRenewalAvailable|| (reserved&&data.localAttemptState==="local_prepared"))&&data.reservationEnabled&&<><p>Reserve consent for this exact job and reward. The signature is valid for 10 minutes and does not broadcast ETH. A separately enabled pilot worker may later execute it within that window.</p><button type="button" disabled={busy||reserved} onClick={authorize}>{reserved?"Consent reserved":busy?"Processing…":data.localRenewalAvailable?"Renew job consent":"Review and sign job consent"}</button>{reserved&&<p role="status">Consent saved. No payment sent by this action. Valid until {new Date(data.consentValidUntil*1000).toLocaleTimeString()}.</p>}</>}{(data.localPilotEnabled||data.localAttemptState==="local_prepared"||data.localAttemptState==="submitted")&&<LocalSettlement jobId={jobId} owner={address} data={data} reserved={reserved}/>}</section>}</details>;
}
