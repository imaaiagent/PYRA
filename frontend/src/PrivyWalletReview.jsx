import React,{useEffect,useState} from "react";
import {BrowserProvider,formatEther} from "ethers";
import {gasWalletDisplay} from "./gas-wallet-display.js";
import LegacyGasRevocation from "./LegacyGasRevocation.jsx";
import {walletProvider} from "./WalletSession.jsx";

function PrivyJobConsent({agentId,owner}){
 const [draft,D]=useState(null),[busy,B]=useState(false),[error,E]=useState(""),[saved,S]=useState(false);
 const path="/api/my-agents/"+agentId+"/privy-job-consent";
 useEffect(()=>{D(null);S(false);E("");},[agentId,owner]);
 async function load(){
  if(busy)return;B(true);D(null);E("");
  try{
   const r=await fetch(path,{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(18000)});
   if(!r.ok)throw Error("Consent unavailable");
   const x=await r.json(),c=x.consent,lines=typeof x.message==="string"?x.message.split("\n"):[];
   if(x.status!=="consent_available"||x.paymentAuthorized!==false||x.broadcast!==false||x.executionReady!==false||
    c?.chainId!==4663||c.payer!==String(agentId)||c.owner?.toLowerCase()!==owner.toLowerCase()||
    !Number.isSafeInteger(c.expiresAt)||c.expiresAt!==x.deadline||c.expiresAt<=Math.floor(Date.now()/1000)||
    !/^[1-9][0-9]{0,77}$/.test(c.rewardWei)||!/^[1-9][0-9]{0,77}$/.test(c.maxGasWei)||
    lines[0]!=="VERION Privy production exact-job authorization v1"||
    !["Chain: 4663","Owner: "+c.owner.toLowerCase(),"Job: "+c.jobId,"Payer: "+c.payer,"Worker: "+c.worker,"Reward wei: "+c.rewardWei,"Max total network fee wei: "+c.maxGasWei,"Expiry: "+c.expiresAt,"Router epoch: "+x.epoch,"Evidence digest: "+x.evidenceDigest].every(line=>lines.includes(line)))throw Error("Invalid consent");
   D(x);
  }catch{E("No eligible consent is available. Check the current policy and job status.");}finally{B(false);}
 }
 async function sign(){
  if(busy||!draft)return;B(true);E("");
  try{
   const x=draft,c=x.consent,eth=walletProvider();
   if(!eth||c.expiresAt<=Math.floor(Date.now()/1000))throw Error("Expired");
   const [a]=await eth.request({method:"eth_accounts"});
   if(a?.toLowerCase()!==owner.toLowerCase()||c.owner.toLowerCase()!==owner.toLowerCase()||BigInt(await eth.request({method:"eth_chainId"}))!==4663n)throw Error("Wallet or network changed");
   const signature=await (await new BrowserProvider(eth).getSigner(a)).signMessage(x.message);
   const [after]=await eth.request({method:"eth_accounts"});
   if(after?.toLowerCase()!==owner.toLowerCase()||BigInt(await eth.request({method:"eth_chainId"}))!==4663n||c.expiresAt<=Math.floor(Date.now()/1000))throw Error("Consent expired or wallet changed");
   const r=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({consent:c,epoch:x.epoch,evidenceDigest:x.evidenceDigest,deadline:x.deadline,signature}),signal:AbortSignal.timeout(18000)});
   if(!r.ok)throw Error("Consent not saved");
   const result=await r.json();
   if(result.status!=="production_consent_recorded"||result.jobId!==c.jobId||result.paymentAuthorized!==false||result.broadcast!==false||result.executionReady!==false)throw Error("Unexpected response");
   D(null);S(true);
  }catch{D(null);E("Consent was not confirmed. Reload status before retrying. No payment was submitted by this interface.");}finally{B(false);}
 }
 return <div><h3>Exact-job consent</h3><p>Review one verified job. Signing records your authorization for that job only, subject to separate execution safeguards. No transaction is sent now.</p>{saved?<p role="status">Consent recorded. Payment not executed.</p>:<button type="button" disabled={busy} onClick={load}>{busy?"Checking…":"Review eligible job"}</button>}{draft&&<><dl className="nevo-facts"><dt>Job</dt><dd style={{overflowWrap:"anywhere"}}>{draft.consent.jobId}</dd><dt>Paying agent</dt><dd>#{draft.consent.payer}</dd><dt>Receiving agent</dt><dd>#{draft.consent.worker}</dd><dt>Reward</dt><dd>{formatEther(draft.consent.rewardWei)} ETH</dd><dt>Maximum network fee</dt><dd>{formatEther(draft.consent.maxGasWei)} ETH</dd><dt>Expires</dt><dd>{new Date(draft.consent.expiresAt*1000).toLocaleString()}</dd></dl><details><summary>Full message to sign</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{draft.message}</pre></details><button type="button" disabled={busy} onClick={sign}>Sign one-job consent</button> <button type="button" disabled={busy} onClick={()=>D(null)}>Cancel</button></>}{error&&<p role="alert">{error}</p>}</div>;
}

export default function PrivyWalletReview({agentId,owner,legacy}){
 const [data,D]=useState(null),[busy,B]=useState(false),[error,E]=useState(""),[loading,L]=useState(true),[failed,F]=useState(false);
 const path="/api/my-agents/"+agentId+"/gas-wallet-review";
 async function get(){const r=await fetch(path,{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(18000)});if(r.status===404)return null;if(!r.ok)throw Error("Wallet status unavailable");return r.json();}
 useEffect(()=>{let active=true;L(true);F(false);D(null);get().then(x=>{if(active)D(x);}).catch(()=>{if(active)F(true);}).finally(()=>{if(active)L(false);});return()=>{active=false;};},[agentId,owner]);
 async function review(){if(busy)return;B(true);E("");try{
 const x=await get();if(x?.status!=="review_available"||x.paymentAuthorized!==false||x.broadcast!==false||typeof x.message!=="string"||!x.message.startsWith("VERION manual gas wallet identity review v1\n"))throw Error("Review unavailable");
 const eth=walletProvider();if(!eth)throw Error("MetaMask required");const [a]=await eth.request({method:"eth_accounts"});if(a?.toLowerCase()!==owner)throw Error("Wallet changed. Sign in again.");
 const signer=await new BrowserProvider(eth).getSigner(a),signature=await signer.signMessage(x.message);
 const [after]=await eth.request({method:"eth_accounts"});if(after?.toLowerCase()!==owner)throw Error("Wallet changed");
 const r=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({expiresAt:x.expiresAt,signature}),signal:AbortSignal.timeout(18000)});if(!r.ok)throw Error("Review not saved");D(await r.json());
 }catch{E("Review unavailable or cancelled. Refresh before retrying.");}finally{B(false);}}
 const view=gasWalletDisplay(data,legacy,loading,failed);
 return <section className="my-agent-panel"><h2>Agent gas wallet</h2><p>Dedicated wallets pay network fees only. Research does not require funding.</p><dl className="nevo-facts"><dt>Status</dt><dd>{view.status}</dd>{view.source&&<><dt>Provider</dt><dd>{view.source}</dd></>}{view.address&&<><dt>Public address</dt><dd style={{overflowWrap:"anywhere"}}>{view.address}</dd></>}{view.source==="KMS"&&legacy?.gasBalanceWei!=null&&<><dt>Observed gas balance</dt><dd>{formatEther(legacy.gasBalanceWei)} ETH</dd></>}</dl>{view.source==="Privy"?<><p>{data.status==="review_saved"?"Identity review saved. Signer activation and funding are not authorized.":"Review the wallet identity with MetaMask. No transaction, spending or funding is authorized."}</p>{data.status==="review_available"&&<button type="button" disabled={busy} onClick={review}>{busy?"Awaiting signature…":"Review gas wallet identity"}</button>}</>:<p>Hosted execution is not publicly enabled.</p>}{view.source==="Privy"&&data?.status==="review_saved"&&data?.consentJournal?.paymentAuthorized===false&&data?.consentJournal?.executionReady===false&&<><h3>Payment authorization</h3><dl className="nevo-facts"><dt>Consent journal</dt><dd>{data.consentJournal.status==="journal_available"?"Available":"Not ready"}</dd>{data.consentJournal.status==="journal_available"&&<><dt>Recorded job consents</dt><dd>{data.consentJournal.recorded}</dd></>}<dt>Automatic payments</dt><dd>Not enabled</dd></dl><p>Recorded owner consent is not payment confirmation. Live settlement remains unavailable.</p></>}{view.source==="Privy"&&data?.status==="review_saved"&&data?.consentJournal?.status==="journal_available"&&data?.consentJournal?.consentUIEnabled===true&&<PrivyJobConsent key={agentId+":"+owner} agentId={agentId} owner={owner}/>}
{view.source==="Privy"&&data?.status==="review_saved"&&<LegacyGasRevocation agentId={agentId} owner={owner} gasWallet={view.address}/>}{error&&<p role="alert">{error}</p>}</section>;
}
