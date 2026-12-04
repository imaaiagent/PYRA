import React,{createContext,useContext,useEffect,useRef,useState} from "react";
import {BrowserProvider} from "ethers";
const Context=createContext(null);
export const walletProvider=()=>window.ethereum?.providers?.find(p=>p.isMetaMask)||(window.ethereum?.isMetaMask?window.ethereum:null);
async function api(path,body){const r=await fetch("/api/auth/"+path,{cache:"no-store",credentials:"same-origin",signal:AbortSignal.timeout(12000),...(body!==undefined?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});if(!r.ok)throw Error("Wallet sign-in unavailable or rejected.");return r.json();}
export function WalletSessionProvider({children}){
 const [address,A]=useState(null),[ready,R]=useState(false),[busy,B]=useState(false),[error,E]=useState("");
 const current=useRef(null),version=useRef(0),working=useRef(false);
 function apply(a){current.current=a;A(a);}
 async function logout(){version.current++;apply(null);E("");try{await api("logout",{});}catch{E("Could not clear server session. Please retry sign out.");}}
 async function check(){if(working.current)return;const v=version.current;try{const {address}=await api("session");const p=walletProvider();const accounts=p?await p.request({method:"eth_accounts"}):[];if(v!==version.current)return;if(address&&accounts[0]?.toLowerCase()===address.toLowerCase())apply(address.toLowerCase());else if(address){apply(null);await api("logout",{});}else apply(null);}catch{if(v===version.current)apply(null);}finally{if(v===version.current)R(true);}}
 useEffect(()=>{check();const p=walletProvider();const changed=accounts=>{if(current.current&&accounts?.[0]?.toLowerCase()!==current.current)logout();};p?.on?.("accountsChanged",changed);p?.on?.("disconnect",logout);const t=setInterval(check,60000);window.addEventListener("focus",check);return()=>{version.current++;clearInterval(t);p?.removeListener?.("accountsChanged",changed);p?.removeListener?.("disconnect",logout);window.removeEventListener("focus",check);};},[]);
 async function signIn(){if(working.current)return;const eth=walletProvider();if(!eth){E("MetaMask not detected.");return;}working.current=true;const v=++version.current;B(true);E("");try{
 const [account]=await eth.request({method:"eth_requestAccounts"});if(!account)throw Error("Connect a wallet first.");
 const owner=account.toLowerCase(),challenge=await api("challenge",{address:owner});const p=new BrowserProvider(eth),signer=await p.getSigner(account);
 const signature=await signer.signMessage(challenge.message);const [latest]=await eth.request({method:"eth_accounts"});if(latest?.toLowerCase()!==owner||v!==version.current)throw Error("Wallet changed. Sign in again.");
 const result=await api("verify",{nonce:challenge.nonce,signature});const [after]=await eth.request({method:"eth_accounts"});if(result.address?.toLowerCase()!==owner||after?.toLowerCase()!==owner||v!==version.current){await api("logout",{});throw Error("Wallet changed. Sign in again.");}apply(owner);
 }catch(e){if(v===version.current){apply(null);E(e.code==="ACTION_REJECTED"||e.code===4001?"Signature cancelled.":e.message);}}finally{working.current=false;B(false);R(true);}}
 return <Context.Provider value={{address,ready,busy,error,signIn,logout}}>{children}</Context.Provider>;
}
export const useWalletSession=()=>useContext(Context);
