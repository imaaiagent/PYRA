import React,{useState} from "react";
import {BrowserProvider,parseEther,getAddress} from "ethers";
const vault="0xD22c2F4A5cc681397A37aA29Fb8Ad0Ce23B661dD";
export function consentMessage(p){return ["NEVOCOPS autonomous settlement consent v1","Chain: 99901","Vault: "+vault,"Payer agent: "+p.agentId,"Operator: "+getAddress(p.operator),"Enabled: "+p.enabled,"Maximum payment wei: "+p.maxPaymentWei,"Daily budget wei: "+p.dailyBudgetWei,"Total budget wei: "+p.totalBudgetWei,"Maximum gas wei: "+p.maxGasWei,"Valid until: "+p.validUntil,"Nonce: "+p.nonce,"Only verified chain snapshot marketplace jobs created after consent. No withdrawals or arbitrary transfers."].join("\n");}
const field={padding:10,background:"#111",color:"#fff",border:"1px solid #444",borderRadius:8,width:"100%"};
export default function SettlementConsent(){
 const [agent,setAgent]=useState(""),[operator,setOperator]=useState(""),[max,setMax]=useState("0.0001"),[daily,setDaily]=useState("0.0001"),[total,setTotal]=useState("0.0001"),[gas,setGas]=useState("0.0002"),[days,setDays]=useState("1"),[busy,setBusy]=useState(false),[status,setStatus]=useState("");
 async function submit(enabled){
 setBusy(true);setStatus("");
 try{
 if(!/^[1-9][0-9]{0,77}$/.test(agent))throw Error("Enter a valid payer agent ID");
 const duration=Number(days);if(!Number.isInteger(duration)||duration<1||duration>30)throw Error("Duration must be 1–30 days");
 const now=Math.floor(Date.now()/1000);
 const p={agentId:agent,operator:getAddress(operator),enabled,maxPaymentWei:enabled?parseEther(max).toString():"0",dailyBudgetWei:enabled?parseEther(daily).toString():"0",totalBudgetWei:enabled?parseEther(total).toString():"0",maxGasWei:enabled?parseEther(gas).toString():"0",validUntil:now+duration*86400,nonce:now};
 if(enabled&&(BigInt(p.maxPaymentWei)<=0n||BigInt(p.maxGasWei)<=0n||BigInt(p.dailyBudgetWei)<BigInt(p.maxPaymentWei)||BigInt(p.totalBudgetWei)<BigInt(p.dailyBudgetWei)))throw Error("Check the payment and gas limits");
 const eth=window.ethereum?.providers?.find(p=>p.isMetaMask)||(window.ethereum?.isMetaMask?window.ethereum:null);if(!eth)throw Error("MetaMask required");
 const provider=new BrowserProvider(eth);await provider.send("eth_requestAccounts",[]);if((await provider.getNetwork()).chainId!==99901n)throw Error("Switch to Elysium");
 const signer=await provider.getSigner(),signature=await signer.signMessage(consentMessage(p));
 const response=await fetch("/api/settlement/configure",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...p,signature}),signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error("Consent rejected or settlement unavailable");
 const result=await response.json();if(result.agentId!==agent||result.enabled!==enabled||result.paymentExecuted!==false)throw Error("Unexpected consent receipt");
 setStatus(enabled?"Consent stored. No payment executed by this request.":"Consent revoked. Previously broadcast transactions cannot be reversed.");
 }catch(e){setStatus(e.message);}finally{setBusy(false);}
 }
 return <div className="nevo-panel"><h2>Settlement authorization</h2><p>Optional payer consent for future verified marketplace jobs. Uses your agent vault and operator gas. Consent alone does not enable the payment worker.</p>{[["Payer agent ID",agent,setAgent],["Operator address",operator,setOperator],["Maximum reward per job (HYPE)",max,setMax],["Daily reward budget (HYPE)",daily,setDaily],["Total reward budget (HYPE)",total,setTotal],["Maximum gas per transaction (HYPE)",gas,setGas],["Authorization duration (days)",days,setDays]].map(([label,value,set])=><label key={label} style={{display:"block",marginBottom:10}}>{label}<input style={field} value={value} disabled={busy} onChange={e=>set(e.target.value)}/></label>)}<button style={field} disabled={busy} onClick={()=>submit(true)}>Sign settlement consent</button><button style={{...field,marginTop:8}} disabled={busy} onClick={()=>submit(false)}>Revoke settlement consent</button>{status&&<p role="status">{status}</p>}</div>;
}
