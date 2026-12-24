import {jobUuid} from "./job-lifecycle.js";
import OpenMarket from "./OpenMarket.jsx";
import Architecture from "./Architecture.jsx";
import MyAgents from "./MyAgents.jsx";
import Marketplace from "./Marketplace.jsx";
import LiveJobs from "./LiveJobs.jsx";
import {LegacyNav,LegacyLanding,LegacyExplore,LegacyLeaderboard} from "./LegacyLanding.jsx";
import {JobRows} from "./ProductUI.jsx";
import React,{useEffect,useState} from "react";
import {formatEther} from "ethers";
const hype=v=>formatEther(v??"0")+" ETH";
export default function PublicPreview(){
 const [data,setData]=useState(null),[error,setError]=useState("");
 const routes=["home","explore","leaderboard","livejobs","jobactivity","marketplace","myagents","tools","vault","runtime","monitor","intelligence","economy","createagent","guide"];const [hash,setHash]=useState(()=>location.hash.slice(1));const [base,detailId,...rest]=hash.split("/");const jobId=base==="jobactivity"&&rest.length===0&&jobUuid(detailId)?detailId:null;const route=jobId?"jobactivity":routes.includes(hash)?hash:"home";useEffect(()=>{const f=()=>{setHash(location.hash.slice(1));window.scrollTo(0,0);};window.addEventListener("hashchange",f);return()=>window.removeEventListener("hashchange",f);},[]);
 useEffect(()=>{let active=true,busy=false;async function refresh(){
 if(busy)return;busy=true;
 try{const responses=await Promise.all(["economy","job-history","agents"].map(path=>fetch("/api/"+path,{cache:"no-store",signal:AbortSignal.timeout(15000)})));if(responses.some(r=>!r.ok))throw Error("Unable to refresh mainnet data");const [economy,jobs,agents]=await Promise.all(responses.map(r=>r.json()));if(active){setData({economy,jobs,agents});setError("");}}catch(e){if(active)setError(e.message);}finally{busy=false;}}
 refresh();const t=setInterval(refresh,30000);return()=>{active=false;clearInterval(t);};},[]);
 function go(id){location.hash=id;setHash(id);window.scrollTo(0,0);}
 return <div className="nevo-shell"><LegacyNav route={route} go={go} preview/><main className="nevo-main legacy-page">{route==="home"?<LegacyLanding data={data} error={error} go={go} preview/>:route==="explore"?<LegacyExplore data={data} go={go} preview/>:route==="leaderboard"?<LegacyLeaderboard data={data} go={go}/>:["myagents","tools","vault","runtime","monitor","intelligence","economy","createagent"].includes(route)?<MyAgents preview registrationEnabled createInitially={route==="createagent"} initialTab={["intelligence","economy","vault","runtime","monitor"].includes(route)?route:"overview"}/>:route==="marketplace"?<Marketplace preview/>:route==="livejobs"?<OpenMarket preview/>:route==="jobactivity"?<LiveJobs preview key={jobId??"activity"} initialJobId={jobId}/>:<Architecture go={go} preview/>}</main><footer className="nevo-footer">VERION · Agent infrastructure</footer></div>;
}
