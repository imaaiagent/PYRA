import "./settlement-panel.css";
import LocalSettlement from "./LocalSettlement.jsx";
import React,{useState,useEffect} from "react";
import {existingPaymentHash} from "./local-reconciliation.js";
import {formatEther,BrowserProvider,getAddress} from "ethers";
import {walletProvider,useWalletSession} from "./WalletSession.jsx";
import {ELYSIUM} from "./elysium-mainnet.js";
import {nativeApprovalMessage} from "./nativeApprovalMessage.js";
const labels={job_not_unpaid_pending:"Job is no longer awaiting payment",participants_or_market_binding:"Marketplace or participant eligibility failed",reward_outside_pilot_limit:"Reward exceeds pilot limit",insufficient_vault_balance:"Insufficient vault balance",dedicated_operator_required:"Dedicated payment operator required",onchain_max_payment:"On-chain payment limit is too low",daily_budget:"On-chain or pilot daily budget exceeded",database_daily_budget:"Daily payment count or budget exceeded",native_evidence_required:"Recorded native evidence required",evidence_or_confirmations:"Evidence or confirmations insufficient",evidence_recheck_failed:"Could not reverify canonical evidence"};
const feeRecoveryJob="03cdefa7-c96b-47c7-aa89-5ec5915d4a4a";
const recoveryLabels={payment_confirmed:"Payment confirmed",versioned_payment_paused:"Payment paused · review required",versioned_renewal_review:"Recovery limits ready for review",versioned_schema_frozen:"Recovery infrastructure installed",versioned_reconciliation_required:"Versioned recovery review required",successor_authorization_recorded:"Authorization recorded",successor_voucher_recorded:"Voucher recorded",successor_expired_review_required:"Authorization expired · review required",review_required:"Recovery review required",expired_reservation_review_required:"Authorization expired",attempt_review_required:"Execution reconciliation required",receipt_review_required:"Receipt reconciliation required"};
function FeeRecoveryPanel({jobId}){
 const {address}=useWalletSession();
 const [data,D]=useState(null),[busy,B]=useState(false),[error,E]=useState("");
 const [preview,P]=useState(null),[previewBusy,PB]=useState(false),[previewError,PE]=useState("");
 const [authorizationBusy,AB]=useState(false),[authorizationStatus,AS]=useState(""),[refreshTick,RT]=useState(0);
 useEffect(()=>{D(null);E("");B(false);P(null);PE("");PB(false);AB(false);AS("");},[address,jobId]);
 async function authorizeRecovery(){
  if(authorizationBusy||authorizationStatus||preview?.authorizationAvailable!==true||preview.ownerAtRequest!==address)return;
  AB(true);let submitted=false;
  try{
   const eth=walletProvider();
   if(!eth||!address)throw Error("Sign in with the payer owner wallet");
   const owner=getAddress(address);
   async function checkWallet(){
    const [account]=await eth.request({method:"eth_accounts"});
    if(!account||getAddress(account)!==owner||await eth.request({method:"eth_chainId"})!==ELYSIUM.chainIdHex)throw Error("Wallet or chain changed");
   }
   await checkWallet();
   const path="/api/fee-recovery-authorization/"+encodeURIComponent(jobId);
   const response=await fetch(path,{cache:"no-store",signal:AbortSignal.timeout(15000)}),j=await response.json();
   if(!response.ok||j.status!=="fee_recovery_signing_prompt"||j.jobId!==jobId||getAddress(j.owner)!==owner||j.payerAgent!==preview.payerAgent||j.workerAgent!==preview.workerAgent||j.rewardWei!==preview.rewardWei||j.feeWei!==preview.feeWei||j.maxGasWei!==preview.maxGasWei||j.maxTotalWei!==preview.maxTotalWei||j.generation!==preview.generation||j.paymentAuthorized!==false||j.broadcast!==false||j.retryAllowed!==false||!Number.isSafeInteger(j.deadline)||!/^0x[0-9a-f]{64}$/.test(j.proofDigest)||!/^0x[0-9a-f]{64}$/.test(j.voucherDigest)||!["identity","consent","release"].every(k=>typeof j.messages?.[k]==="string"&&j.messages[k].length<8192))throw Error("Authorization unavailable");
   const signer=await new BrowserProvider(eth).getSigner(owner),signatures={};
   for(const [key,field] of [["identity","identitySignature"],["consent","consentSignature"],["release","releaseSignature"]]){
    await checkWallet();
    if(j.deadline-Math.floor(Date.now()/1000)<=200)throw Error("Authorization window too short. No submission made.");
    signatures[field]=await signer.signMessage(j.messages[key]);
   }
   await checkWallet();
   if(j.deadline-Math.floor(Date.now()/1000)<=200)throw Error("Authorization window too short. No submission made.");
   submitted=true;
   const posted=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...signatures,deadline:j.deadline,proofDigest:j.proofDigest,voucherDigest:j.voucherDigest,...(j.generation!==undefined?{generation:j.generation}:{})}),signal:AbortSignal.timeout(25000)}),result=await posted.json();
   if(!posted.ok||result.status!=="fee_recovery_authorization_recorded"||result.jobId!==jobId||result.proofDigest!==j.proofDigest||result.voucherDigest!==j.voucherDigest||(j.generation!==undefined&&result.generation!==j.generation)||result.broadcast!==false||result.paymentAuthorized!==false)throw Error("Authorization outcome requires review");
   AS("Authorization recorded. Checking payment status…");
   P(null);D(old=>old?{...old,state:"successor_authorization_recorded",authorizationGeneration:result.generation??old.authorizationGeneration,authorizationAvailable:false}:old);RT(x=>x+1);
  }catch{AS(submitted?"Submission outcome requires reconciliation. Do not resubmit.":"Authorization was not submitted. Recheck readiness before requesting a new prompt.");P(null);RT(x=>x+1);}
  finally{AB(false);}
 }

 async function checkPreview(){
  if(previewBusy||!address)return;
  const ownerAtRequest=address;PB(true);P(null);PE("");
  try{
   const r=await fetch("/api/fee-recovery-preview/"+encodeURIComponent(jobId),{cache:"no-store",signal:AbortSignal.timeout(15000)}),j=await r.json();
   if(!r.ok||j.jobId!==jobId||j.authorizationEnabled!==false||j.paymentAuthorized!==false||j.broadcast!==false||j.recoveryAuthorized!==false||j.retryAllowed!==false)throw Error("Recovery preview unavailable");
   if(j.status==="fee_recovery_preview_budget_blocked"){PE("Current settlement budget does not pass review.");return;}
   if(j.status!=="fee_recovery_preview_reviewed_only"||j.payerAgent!=="2"||j.workerAgent!=="1"||j.rewardWei!=="10000000000000"||j.feeWei!=="20000000000"||j.maxGasWei!=="10000000000000"||j.maxTotalWei!=="20020000000000")throw Error("Recovery preview unavailable");
   P({...j,ownerAtRequest});
  }catch{PE("Recovery preview unavailable. No authorization or payment was made.");}finally{PB(false);}
 }
 useEffect(()=>{
  if(!address)return;
  const c=new AbortController();let timer,first=true;
  async function poll(){
   if(first)B(true);
   try{
    const r=await fetch("/api/fee-recovery-status/"+encodeURIComponent(jobId),{cache:"no-store",signal:AbortSignal.any([c.signal,AbortSignal.timeout(15000)])});
    const j=await r.json();
    if(!r.ok||j.jobId!==jobId||j.mode!=="read_only_fee_recovery"||j.paymentAuthorized!==false||j.recoveryAuthorized!==false||j.broadcast!==false||j.retryAllowed!==false||!Object.hasOwn(recoveryLabels,j.state))throw Error("Recovery status unavailable");
    if(j.state==="payment_confirmed"&&(j.paymentConfirmed!==true||j.accountingRecorded!==true||j.onChainSettled!==true||j.jobStatus!=="completed"||!/^0x[0-9a-f]{64}$/.test(j.receipt?.txHash||"")||j.receipt?.rewardWei!=="10000000000000"||j.receipt?.feeWei!=="20000000000"||!/^(0|[1-9][0-9]*)$/.test(j.receipt?.actualNetworkFeeWei||"")))throw Error("Payment receipt unavailable");
    if(c.signal.aborted)return;
    D(j);E("");
    if(!["expired_reservation_review_required","versioned_renewal_review"].includes(j.state))P(null);
   }catch{if(!c.signal.aborted){E("Current payment status unavailable. Do not submit another authorization.");P(null);}}
   finally{if(!c.signal.aborted){B(false);first=false;timer=setTimeout(poll,5000);}}
  }
  poll();
  return()=>{c.abort();clearTimeout(timer);};
 },[address,jobId,refreshTick]);
 return <div className="settlement-panel"><div className="settlement-heading"><span>Settlement recovery</span><strong>{busy?"Checking…":data?recoveryLabels[data.state]:"Payment paused"}</strong></div><div className="settlement-body" aria-live="polite">
 {!address?<p className="settlement-notice">Sign in with the payer owner wallet to view recovery status.</p>:error?<p className="settlement-notice" role="alert">{error}</p>:data?.state==="payment_confirmed"?<><p className="settlement-notice">Payment confirmed on-chain. Reward and protocol fee recorded. No further authorization required.</p><dl className="settlement-technical"><dt>Reward paid</dt><dd>{formatEther(data.receipt.rewardWei)} ETH</dd><dt>Protocol fee</dt><dd>{formatEther(data.receipt.feeWei)} ETH</dd><dt>Network fee</dt><dd>{formatEther(data.receipt.actualNetworkFeeWei)} ETH</dd><dt>Authorization</dt><dd>Generation {data.authorizationGeneration}</dd></dl><a className="settlement-action" href={"https://robinhoodchain.blockscout.com/tx/"+data.receipt.txHash} target="_blank" rel="noopener noreferrer">View transaction</a></>:data?<><p>{data.onChainSettled?"On-chain settlement observed. Accounting must be reconciled.":"Payment is not confirmed on-chain."}</p>{data.authorizationGeneration!=null&&<p>Authorization generation {data.authorizationGeneration}</p>}<button className="settlement-action" type="button" disabled={busy||authorizationBusy} onClick={()=>RT(x=>x+1)}>Refresh payment status</button>{data.state==="versioned_schema_frozen"&&<dl className="settlement-technical"><dt>Last authorization generation</dt><dd>{data.authorizationGeneration}</dd><dt>Database lifecycle</dt><dd>Frozen</dd><dt>Automatic payment</dt><dd>Disabled</dd></dl>}{["expired_reservation_review_required","versioned_renewal_review"].includes(data.state)&&!authorizationStatus&&<><button className="settlement-action" type="button" disabled={previewBusy} onClick={checkPreview}>{previewBusy?"Checking…":"Review recovery limits"}</button>{previewError&&<p role="alert">{previewError}</p>}{preview?.ownerAtRequest===address&&<dl className="settlement-technical"><dt>Reward</dt><dd>{formatEther(preview.rewardWei)} ETH</dd><dt>Protocol fee</dt><dd>{formatEther(preview.feeWei)} ETH (0.2%)</dd><dt>Maximum network fee</dt><dd>{formatEther(preview.maxGasWei)} ETH</dd><dt>Maximum total</dt><dd>{formatEther(preview.maxTotalWei)} ETH</dd></dl>}{preview?.ownerAtRequest===address&&preview.authorizationAvailable===true&&<button type="button" className="settlement-action" disabled={authorizationBusy||Boolean(authorizationStatus)} onClick={authorizeRecovery}>{authorizationBusy?"Waiting for wallet…":"Authorize this job only"}</button>}</>}{authorizationStatus&&["expired_reservation_review_required","versioned_renewal_review"].includes(data.state)&&<p role="status">{authorizationStatus}</p>}<p className="settlement-notice">{data.state==="versioned_schema_frozen"?"Recovery database is installed and locked. No new authorization is requested until both workers pass readiness and the release is reviewed.":data.state==="versioned_payment_paused"?"Authorization is recorded, but payment execution is paused for operator review. Do not sign again.":data.state==="versioned_reconciliation_required"?"Versioned recovery requires reconciliation. Do not sign again.":data.state==="successor_expired_review_required"?"The latest authorization has expired. Payment is not confirmed. Do not sign again; operator reconciliation is required.":data.state==="successor_authorization_recorded"||data.state==="successor_voucher_recorded"?"Authorization is recorded. Payment is not confirmed. Do not submit another authorization.":data.state==="attempt_review_required"||data.state==="receipt_review_required"?"Payment evidence requires reconciliation. Do not submit another authorization.":"Review the current limits only if authorization is available."}</p></>:null}
 </div></div>;
}
export default function SettlementPreview({jobId}){
 return jobId===feeRecoveryJob?<FeeRecoveryPanel key={jobId} jobId={jobId}/>:<NativeSettlementPreview key={jobId} jobId={jobId}/>;
}
function NativeSettlementPreview({jobId}){
 const [data,D]=useState(null),[busy,B]=useState(false),[error,E]=useState(""),[reserved,R]=useState(false);
 const {address}=useWalletSession();
 const [paymentResult,setPaymentResult]=useState(null),[recoveryApproved,setRecoveryApproved]=useState(false);
 function recoveryRecord(){try{return JSON.parse(sessionStorage.getItem("verion.localSettlement."+jobId)||"null");}catch{return null;}}
 function canRecover(){const s=recoveryRecord(),r=paymentResult;return Boolean(data?.localRenewalAvailable&&data?.reservationEnabled&&!reserved&&s?.prompted&&!s?.previousHash&&/^0x[0-9a-f]{64}$/i.test(s?.hash||"")&&s.approval?.jobId===jobId&&r?.status==="not_found"&&r.retryAuthorized===false&&r.hash===s.hash.toLowerCase()&&Number.isSafeInteger(s.nonce)&&r.latestNonce===s.nonce&&r.pendingNonce===s.nonce&&r.reservedNonce===String(s.nonce));}
 // A wallet prompt or hash is an unresolved attempt, even when the RPC cannot see it.
 function recoveryLocked(){
  if(paymentResult)return true;
  try{const saved=JSON.parse(sessionStorage.getItem("verion.localSettlement."+jobId)||"null");return Boolean(saved?.prompted||saved?.hash);}catch{return true;}
 }
 async function check(){if(busy)return;B(true);D(null);E("");R(false);setRecoveryApproved(false);setPaymentResult(null);try{const r=await fetch("/api/settlement-preview/"+encodeURIComponent(jobId),{cache:"no-store",signal:AbortSignal.timeout(15000)}),j=await r.json();if(!r.ok||j.jobId!==jobId||j.mode!=="read_only_preflight"||j.paymentAuthorized!==false||j.paymentExecutionEnabled!==false||!Array.isArray(j.blockers))throw Error("Settlement checks unavailable");D(j);R(Number.isSafeInteger(j.consentValidUntil)&&j.consentValidUntil>Math.floor(Date.now()/1000));}catch(e){E(e.message);}finally{B(false);}}
 useEffect(()=>{if(existingPaymentHash(recoveryRecord(),jobId,address)){const timer=setTimeout(()=>check(),0);return()=>clearTimeout(timer);}},[jobId,address]);
 async function authorize(recover=false){
 if(busy||reserved||(recover?!canRecover():recoveryLocked())||!(data?.checksPassed||data?.localRenewalAvailable)||!data.reservationEnabled)return;
 const recoveryHash=recover?recoveryRecord().hash:null;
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
 const response=await fetch("/api/settlement-reservation/"+encodeURIComponent(jobId),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({approval,signature,...(recover?{recoveryHash}:{})}),signal:AbortSignal.timeout(25000)});
 const result=await response.json();
 if(!response.ok||result.jobId!==jobId||result.reserved!==true||result.paymentAuthorized!==false||result.paymentExecutionEnabled!==false)throw Error(result.error||"Reservation unavailable; check before retrying");
 R(true);setRecoveryApproved(recover);D(old=>({...old,consentValidUntil:approval.validUntil}));
 }catch(e){E(e.message);}finally{B(false);}
 }

 const blockers=data?.blockers.filter(k=>!(k==="job_not_unpaid_pending"&&data.localAttemptState==="local_prepared"))??[];
 const status=paymentResult?.paymentConfirmed?"Payment confirmed":paymentResult?.status==="failed"?"Payment failed":paymentResult?.status==="not_found"?"Transaction not found":paymentResult?.status==="nonce_consumed"||paymentResult?.status==="receipt_only"?"Recovery required":paymentResult?.status==="nonce_pending"?"Nonce pending":paymentResult?"Awaiting confirmation":data?.localAttemptState==="local_prepared"?"Payment prepared":data?.checksPassed?"Ready for settlement":data?"Checks required":"Payment pending";
 return <div className="settlement-panel"><div className="settlement-heading"><span>Settlement</span><strong>{status}</strong></div><button className="settlement-action" type="button" disabled={busy} onClick={check}>{busy?"Checking…":data?"Refresh status":"Check payment status"}</button>{error&&<p className="settlement-notice" role="alert">{error}</p>}{data&&<div className="settlement-body" aria-live="polite">
 {blockers.length>0&&<div className="settlement-notice">{blockers.map(k=><p key={k}>{labels[k]??k}</p>)}</div>}
 {!recoveryLocked()&&(data.checksPassed||data.localRenewalAvailable||(reserved&&data.localAttemptState==="local_prepared"))&&data.reservationEnabled&&!reserved&&<button className="settlement-action" type="button" disabled={busy} onClick={()=>authorize()}>{data.localRenewalAvailable?"Renew approval":"Approve job reward"}</button>}
 {canRecover()&&<div className="settlement-notice"><p>Original hash not found and the reserved nonce is unused. Only recover the exact same job and nonce; never change the nonce in your wallet.</p><button className="settlement-action" type="button" disabled={busy} onClick={()=>authorize(true)}>Authorize same-nonce recovery</button></div>}
 {(data.localPilotEnabled||data.localAttemptState==="local_prepared"||data.localAttemptState==="submitted")&&<LocalSettlement jobId={jobId} owner={address} data={data} reserved={reserved} recoveryApproved={recoveryApproved} onResult={setPaymentResult}/>} 
 {recoveryLocked()&&!paymentResult?.paymentConfirmed&&<p className="settlement-notice">Existing payment requires reconciliation before a new approval.</p>}
 {Number.isSafeInteger(paymentResult?.latestNonce)&&Number.isSafeInteger(paymentResult?.pendingNonce)&&<details className="settlement-technical"><summary>Nonce diagnostics</summary><dl><dt>Reserved nonce</dt><dd>{paymentResult.reservedNonce}</dd><dt>Latest nonce</dt><dd>{paymentResult.latestNonce}</dd><dt>Pending nonce</dt><dd>{paymentResult.pendingNonce}</dd><dt>Retry authorized</dt><dd>No</dd></dl></details>}
 <details className="settlement-technical"><summary>Technical details</summary><dl><dt>Reward</dt><dd>{formatEther(data.rewardWei)} ETH</dd><dt>Evidence</dt><dd>{data.evidenceVerified?"Verified":"Not confirmed"} · {data.confirmations} confirmations</dd><dt>Owner approval</dt><dd>{reserved?"Reserved until "+new Date(data.consentValidUntil*1000).toLocaleTimeString():"Not active"}</dd><dt>Automatic payment</dt><dd>Disabled</dd></dl><p>Approval does not send funds. This internal pilot requires a separate operator wallet confirmation.</p></details>
 </div>}</div>;
}
