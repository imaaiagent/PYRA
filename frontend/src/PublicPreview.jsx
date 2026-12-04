import {Logo,HomeContent} from "./ProductUI.jsx";
import React,{useEffect,useState} from "react";
import {formatEther} from "ethers";
const hype=v=>formatEther(v??"0")+" HYPE";
export default function PublicPreview(){
 const [data,setData]=useState(null),[error,setError]=useState("");
 useEffect(()=>{let active=true,busy=false;async function refresh(){
 if(busy)return;busy=true;
 try{const responses=await Promise.all(["economy","job-history","agents"].map(path=>fetch("/api/"+path,{cache:"no-store",signal:AbortSignal.timeout(15000)})));if(responses.some(r=>!r.ok))throw Error("Unable to refresh mainnet data");const [economy,jobs,agents]=await Promise.all(responses.map(r=>r.json()));if(active){setData({economy,jobs,agents});setError("");}}catch(e){if(active)setError(e.message);}finally{busy=false;}}
 refresh();const t=setInterval(refresh,30000);return()=>{active=false;clearInterval(t);};},[]);
 function go(id){document.getElementById(id)?.scrollIntoView({behavior:"smooth"});}
 return <div className="nevo-shell"><header className="nevo-header"><button className="nevo-brand" onClick={()=>go("overview")}><Logo/><span className="nevo-network">Elysium</span></button><nav aria-label="Main navigation"><a href="#overview">Overview</a><a href="#agents">Explore</a><a href="#settlements">Jobs</a></nav><span className="nevo-pill">Public preview</span></header><main className="nevo-main" id="overview"><HomeContent data={data} error={error} preview go={go}/></main><footer className="nevo-footer">NEVOCOPS · Agent infrastructure</footer></div>;
}
