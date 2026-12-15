import React,{useState} from "react";
import {BrowserProvider,Contract,getAddress,keccak256,ZeroAddress} from "ethers";
import {walletProvider} from "./WalletSession.jsx";
import {ELYSIUM,VAULT_ABI} from "./elysium-mainnet.js";
import {buildRouterPolicyPlan} from "./router-policy-plan.js";
export default function RouterPolicyPreview({agentId,owner}){
 const [max,M]=useState("0.00001"),[daily,D]=useState("0.00003"),[total,T]=useState("0.0001"),[hours,H]=useState("24"),[recipients,R]=useState(""),[review,Q]=useState(null),[busy,B]=useState(false),[error,E]=useState("");
 if(import.meta.env.VITE_VERION_ROUTER_PREVIEW_ENABLED!=="true")return null;
 async function inspect(){
  B(true);Q(null);E("");
  try{
   const eth=walletProvider(),router=getAddress(import.meta.env.VITE_VERION_ROUTER_ADDRESS),verifier=getAddress(import.meta.env.VITE_VERION_ROUTER_VERIFIER),hash=import.meta.env.VITE_VERION_ROUTER_CODE_HASH;
   if(!eth||!/^0x[0-9a-f]{64}$/i.test(hash||""))throw Error("Router preview configuration unavailable");
   const [account]=await eth.request({method:"eth_accounts"});if(!account||getAddress(account)!==getAddress(owner))throw Error("Connect the owner wallet");
   const p=new BrowserProvider(eth);if((await p.getNetwork()).chainId!==4663n)throw Error("Connect Robinhood Chain");
   const block=await p.getBlock("latest"),at={blockTag:block.number},code=await p.getCode(router,block.number);
   if(code==="0x"||keccak256(code).toLowerCase()!==hash.toLowerCase())throw Error("Unverified router code");
   const v=new Contract(ELYSIUM.vault,VAULT_ABI,p),r=new Contract(router,["function vault() view returns(address)"],p);
   if(getAddress(await r.vault(at))!==getAddress(ELYSIUM.vault))throw Error("Router vault mismatch");
   const agent=await v.agents(agentId,at);if(getAddress(agent.owner)!==getAddress(owner))throw Error("Owner mismatch");
   const plan=buildRouterPolicyPlan({agentId:String(agentId),owner,router,vault:ELYSIUM.vault,verifier,max,daily,total,hours:Number(hours),recipients:recipients.split(",").map(x=>x.trim()).filter(Boolean),chainId:4663n,blockTimestamp:block.timestamp});
   for(const id of plan.workers)if(getAddress((await v.agents(id,at)).owner)===ZeroAddress)throw Error("Recipient does not exist");
   if((await p.getBlock(block.number))?.hash!==block.hash)throw Error("Chain changed; review again");
   Q({...plan,currentOperator:agent.operator});
  }catch(e){E(e?.shortMessage?"Router preview unavailable":e?.message||"Router preview unavailable");}finally{B(false);}
 }
 const field=(label,value,set)=><label>{label}<input disabled={busy} value={value} onChange={e=>{set(e.target.value);Q(null);}}/></label>;
 return <section className="my-agent-panel"><h2>Shared settlement · preview</h2><p>Use a shared router instead of a dedicated wallet. The owner chooses exact payment limits and approved recipients. This preview never sends transactions.</p><div className="market-form">{field("Maximum per payment (ETH)",max,M)}{field("Daily limit (ETH)",daily,D)}{field("Total authorization (ETH)",total,T)}{field("Duration (hours, 1–168)",hours,H)}{field("Approved recipient agent IDs, comma separated",recipients,R)}<button disabled={busy} onClick={inspect}>{busy?"Checking…":"Review shared settlement policy"}</button>{review&&<dl className="nevo-facts"><dt>Current operator</dt><dd>{review.currentOperator}</dd><dt>Proposed router</dt><dd>{review.router}</dd><dt>Verifier</dt><dd>{review.verifier}</dd><dt>Approved recipients</dt><dd>{review.workers.join(", ")}</dd><dt>Expires</dt><dd>{new Date(review.expiresAt*1000).toLocaleString()}</dd><dt>Required owner transactions</dt><dd>2 · configure router, then authorize router in vault</dd><dt>Status</dt><dd>Review only · no transaction sent</dd></dl>}{error&&<p role="status">{error}</p>}</div></section>;
}
