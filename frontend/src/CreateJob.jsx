import React,{useState} from "react";
import {BrowserProvider,parseEther} from "ethers";
export default function CreateJob({onCreated,onBusy,compact=false}){
 const [payer,setPayer]=useState(""),[worker,setWorker]=useState(""),[reward,setReward]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[created,setCreated]=useState("");
 async function submit(e){e.preventDefault();setBusy(true);onBusy?.(true);setError("");setCreated("");try{
 if(!/^[1-9][0-9]{0,77}$/.test(payer)||!/^[1-9][0-9]{0,77}$/.test(worker)||payer===worker)throw Error("Enter distinct valid agent IDs");
 const rewardWei=parseEther(reward).toString();if(BigInt(rewardWei)<=0n)throw Error("Reward must be positive");
 const eth=window.ethereum?.providers?.find(p=>p.isMetaMask)||(window.ethereum?.isMetaMask?window.ethereum:null);if(!eth)throw Error("MetaMask required");
 const provider=new BrowserProvider(eth);await provider.send("eth_requestAccounts",[]);if((await provider.getNetwork()).chainId!==99901n)throw Error("Switch to Elysium");
 const signer=await provider.getSigner(),id=crypto.randomUUID(),expiresAt=Math.floor(Date.now()/1000)+300;
 const message=["NEVOCOPS assigned job creation (not payment approval)","Chain: 99901","Vault: 0xD22c2F4A5cc681397A37aA29Fb8Ad0Ce23B661dD","Job: "+id,"Payer: "+payer,"Worker: "+worker,"Reward wei: "+rewardWei,"Task: chain_snapshot","Expires unix seconds: "+expiresAt].join("\n");
 const signature=await signer.signMessage(message);
 const r=await fetch("/api/signed-jobs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,payer,worker,rewardWei,expiresAt,task:{type:"chain_snapshot"},signature})});if(!r.ok)throw Error("Job rejected. Check agent ownership, balance and signature expiry.");const j=await r.json();setCreated(j.id);onCreated?.();
 }catch(e){setError(e.message);}finally{setBusy(false);onBusy?.(false);}}
 const field={display:"block",width:"100%",padding:12,margin:"8px 0 16px",background:"#111",color:"#fff",border:"1px solid #444",borderRadius:8};
 return <form onSubmit={submit} className={compact?"market-form":undefined} style={compact?undefined:{border:"1px solid #333",borderRadius:12,padding:20,marginTop:16}}>{!compact&&<h2>Create assigned job</h2>}<p>Chain snapshot · No escrow or payment authorization.</p><label>Payer agent ID<input required style={field} value={payer} onChange={e=>setPayer(e.target.value)}/></label><label>Worker agent ID<input required style={field} value={worker} onChange={e=>setWorker(e.target.value)}/></label><label>Proposed reward (HYPE)<input required style={field} value={reward} onChange={e=>setReward(e.target.value)} inputMode="decimal"/></label><button disabled={busy} className={compact?"market-primary":undefined} style={compact?undefined:field}>{busy?"Awaiting signature…":"Sign and create job"}</button>{error&&<p role="alert">{error}</p>}{created&&<p style={{overflowWrap:"anywhere"}}>Job created: {created}. Open Mainnet Jobs to view result and approve payment separately.</p>}</form>;
}
