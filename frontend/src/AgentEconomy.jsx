import {jobUuid} from "./job-lifecycle.js";
import OpenMarket from "./OpenMarket.jsx";
import Architecture from "./Architecture.jsx";
import {LegacyNav,LegacyLanding,LegacyExplore,LegacyLeaderboard} from "./LegacyLanding.jsx";
import PublicPreview from "./PublicPreview.jsx";
import React,{useState,useEffect} from "react";
import {formatEther} from "ethers";
import MyAgents from "./MyAgents.jsx";
import {WalletSessionProvider} from "./WalletSession.jsx";
import Marketplace from "./Marketplace.jsx";
import LiveJobs from "./LiveJobs.jsx";
import "./production.css";
const pages=[["myagents","My Agents"],["createagent","Create agent"],["tools","My Agents"],["explore","Explore"],["leaderboard","Leaderboard"],["home","Overview"],["marketplace","Marketplace"],["intelligence","Intelligence"],["livejobs","Jobs"],["jobactivity","Job activity"],["economy","Economy"],["vault","Agent Vault"],["runtime","Agents"],["monitor","Runtime"],["guide","Guide"]];
function Overview({go,route}){
 const [data,setData]=useState(null),[error,setError]=useState("");
 useEffect(()=>{let active=true,busy=false;async function load(){if(busy)return;busy=true;try{const responses=await Promise.all(["economy","job-history","agents"].map(x=>fetch("/api/"+x,{signal:AbortSignal.timeout(15000)})));if(responses.some(r=>!r.ok))throw Error("Unable to refresh mainnet data");const [economy,jobs,agents]=await Promise.all(responses.map(r=>r.json()));if(active){setData({economy,jobs,agents});setError("");}}catch(e){if(active)setError(e.message);}finally{busy=false;}}load();const t=setInterval(load,30000);return()=>{active=false;clearInterval(t);};},[]);
 return route==="explore"?<LegacyExplore data={data} go={go}/>:route==="leaderboard"?<LegacyLeaderboard data={data} go={go}/>:<LegacyLanding data={data} error={error} go={go}/>;
}
function PilotApp(){const [hash,setHash]=useState(()=>location.hash.slice(1));const [base,detailId,...rest]=hash.split("/");const jobId=base==="jobactivity"&&rest.length===0&&jobUuid(detailId)?detailId:null;const route=jobId?"jobactivity":pages.some(([k])=>k===hash)?hash:"home";useEffect(()=>{const f=()=>{setHash(location.hash.slice(1));window.scrollTo(0,0);};window.addEventListener("hashchange",f);return()=>window.removeEventListener("hashchange",f);},[]);function go(k){location.hash=k;setHash(k);window.scrollTo(0,0);}return <div className="nevo-shell"><LegacyNav route={route} go={go}/><main className="nevo-main legacy-page">{["home","explore","leaderboard"].includes(route)?<Overview route={route} go={go}/>:route==="marketplace"?<Marketplace/>:route==="livejobs"?<OpenMarket/>:route==="jobactivity"?<LiveJobs key={jobId??"activity"} initialJobId={jobId}/>:route==="guide"?<Architecture go={go}/>:<MyAgents initialTab={["intelligence","economy","vault","runtime","monitor"].includes(route)?route:"overview"} createInitially={route==="createagent"}/>}</main><footer className="nevo-footer">VERION · Agent infrastructure · No guaranteed earnings</footer></div>;}


export default function App(){const [mode,setMode]=useState(null);useEffect(()=>{let active=true;fetch("/api/access-mode",{cache:"no-store",signal:AbortSignal.timeout(10000)}).then(r=>{if(!r.ok)throw Error("Unavailable");return r.json();}).then(v=>{if(active)setMode(v.mode==="pilot"?"pilot":"public_preview");}).catch(()=>{if(active)setMode("public_preview");});return()=>{active=false;};},[]);if(mode===null)return <main className="nevo-main"><p>Loading VERION…</p></main>;return <WalletSessionProvider>{mode==="pilot"?<PilotApp/>:<PublicPreview/>}</WalletSessionProvider>;}
