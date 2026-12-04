import MyAgents from "./MyAgents.jsx";
import Marketplace from "./Marketplace.jsx";
import LiveJobs from "./LiveJobs.jsx";
import {LegacyNav,LegacyLanding,LegacyExplore,LegacyLeaderboard} from "./LegacyLanding.jsx";
import {JobRows} from "./ProductUI.jsx";
import React,{useEffect,useState} from "react";
import {formatEther} from "ethers";
const hype=v=>formatEther(v??"0")+" HYPE";
export default function PublicPreview(){
 const [data,setData]=useState(null),[error,setError]=useState("");
 const routes=["home","explore","leaderboard","livejobs","marketplace","myagents","tools","vault","runtime","intelligence","economy","createagent","guide"];const [route,setRoute]=useState(()=>routes.includes(location.hash.slice(1))?location.hash.slice(1):"home");useEffect(()=>{const f=()=>{setRoute(routes.includes(location.hash.slice(1))?location.hash.slice(1):"home");window.scrollTo(0,0);};window.addEventListener("hashchange",f);return()=>window.removeEventListener("hashchange",f);},[]);
 useEffect(()=>{let active=true,busy=false;async function refresh(){
 if(busy)return;busy=true;
 try{const responses=await Promise.all(["economy","job-history","agents"].map(path=>fetch("/api/"+path,{cache:"no-store",signal:AbortSignal.timeout(15000)})));if(responses.some(r=>!r.ok))throw Error("Unable to refresh mainnet data");const [economy,jobs,agents]=await Promise.all(responses.map(r=>r.json()));if(active){setData({economy,jobs,agents});setError("");}}catch(e){if(active)setError(e.message);}finally{busy=false;}}
 refresh();const t=setInterval(refresh,30000);return()=>{active=false;clearInterval(t);};},[]);
 function go(id){location.hash=id;setRoute(id);window.scrollTo(0,0);}
 return <div className="nevo-shell"><LegacyNav route={route} go={go} preview/><main className="nevo-main legacy-page">{route==="home"?<LegacyLanding data={data} error={error} go={go} preview/>:route==="explore"?<LegacyExplore data={data} go={go} preview/>:route==="leaderboard"?<LegacyLeaderboard data={data} go={go}/>:["myagents","tools","vault","runtime","intelligence","economy","createagent"].includes(route)?<MyAgents preview initialTab={["intelligence","economy"].includes(route)?route:"overview"}/>:route==="marketplace"?<Marketplace preview/>:route==="livejobs"?<LiveJobs preview/>:<section className="nevo-module"><h1>Architecture</h1><p>NEVOCOPS connects owner-funded Elysium agents, scoped delegation, verified chain snapshot jobs and HYPE settlements.</p><p>Public preview is read-only. No public automated payments, onboarding or holder distributions. The vault is experimental and unaudited.</p></section>}</main><footer className="nevo-footer">NEVOCOPS · Agent infrastructure</footer></div>;
}
