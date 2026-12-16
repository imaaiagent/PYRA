import React,{useEffect,useState} from "react";
import {BrowserProvider} from "ethers";
import {walletProvider} from "./WalletSession.jsx";
export default function PrivyWalletReview({agentId,owner}){
 const [data,D]=useState(null),[busy,B]=useState(false),[error,E]=useState("");
 const path="/api/my-agents/"+agentId+"/gas-wallet-review";
 async function get(){const r=await fetch(path,{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(18000)});return r.ok?await r.json():null;}
 useEffect(()=>{let active=true;get().then(x=>{if(active)D(x);}).catch(()=>{});return()=>{active=false;};},[agentId,owner]);
 async function review(){if(busy)return;B(true);E("");try{
 const x=await get();if(x?.status!=="review_available"||x.paymentAuthorized!==false||x.broadcast!==false||typeof x.message!=="string"||!x.message.startsWith("VERION manual gas wallet identity review v1\n"))throw Error("Review unavailable");
 const eth=walletProvider();if(!eth)throw Error("MetaMask required");const [a]=await eth.request({method:"eth_accounts"});if(a?.toLowerCase()!==owner)throw Error("Wallet changed. Sign in again.");
 const signer=await new BrowserProvider(eth).getSigner(a),signature=await signer.signMessage(x.message);
 const [after]=await eth.request({method:"eth_accounts"});if(after?.toLowerCase()!==owner)throw Error("Wallet changed");
 const r=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({expiresAt:x.expiresAt,signature}),signal:AbortSignal.timeout(18000)});if(!r.ok)throw Error("Review not saved");D(await r.json());
 }catch{E("Review unavailable or cancelled. Refresh before retrying.");}finally{B(false);}}
 if(!data)return null;
 return <div><h3>Dedicated gas wallet · restricted review</h3><p style={{overflowWrap:"anywhere"}}>{data.gasWallet}</p><p>{data.status==="review_saved"?"Identity review saved. Execution remains disabled.":"Review the wallet identity with MetaMask. No transaction, spending or funding is authorized."}</p>{data.status==="review_available"&&<button type="button" disabled={busy} onClick={review}>{busy?"Awaiting signature…":"Review gas wallet identity"}</button>}{error&&<p role="alert">{error}</p>}</div>;
}
