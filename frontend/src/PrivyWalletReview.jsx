import React,{useEffect,useState} from "react";
import {BrowserProvider,formatEther} from "ethers";
import {gasWalletDisplay} from "./gas-wallet-display.js";
import LegacyGasRevocation from "./LegacyGasRevocation.jsx";
import {walletProvider} from "./WalletSession.jsx";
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
 return <section className="my-agent-panel"><h2>Agent gas wallet</h2><p>Dedicated wallets pay network fees only. Research does not require funding.</p><dl className="nevo-facts"><dt>Status</dt><dd>{view.status}</dd>{view.source&&<><dt>Provider</dt><dd>{view.source}</dd></>}{view.address&&<><dt>Public address</dt><dd style={{overflowWrap:"anywhere"}}>{view.address}</dd></>}{view.source==="KMS"&&legacy?.gasBalanceWei!=null&&<><dt>Observed gas balance</dt><dd>{formatEther(legacy.gasBalanceWei)} ETH</dd></>}</dl>{view.source==="Privy"?<><p>{data.status==="review_saved"?"Identity review saved. Signer activation and funding are not authorized.":"Review the wallet identity with MetaMask. No transaction, spending or funding is authorized."}</p>{data.status==="review_available"&&<button type="button" disabled={busy} onClick={review}>{busy?"Awaiting signature…":"Review gas wallet identity"}</button>}</>:<p>Hosted execution is not publicly enabled.</p>}{view.source==="Privy"&&data?.status==="review_saved"&&data?.consentJournal?.paymentAuthorized===false&&data?.consentJournal?.executionReady===false&&<><h3>Payment authorization</h3><dl className="nevo-facts"><dt>Consent journal</dt><dd>{data.consentJournal.status==="journal_available"?"Available":"Not ready"}</dd>{data.consentJournal.status==="journal_available"&&<><dt>Recorded job consents</dt><dd>{data.consentJournal.recorded}</dd></>}<dt>Automatic payments</dt><dd>Not enabled</dd></dl><p>Recorded owner consent is not payment confirmation. Live settlement remains unavailable.</p></>}{view.source==="Privy"&&data?.status==="review_saved"&&<LegacyGasRevocation agentId={agentId} owner={owner} gasWallet={view.address}/>}{error&&<p role="alert">{error}</p>}</section>;
}
