import React,{useState} from "react";
import {BrowserProvider,Contract,getAddress,keccak256,ZeroAddress,formatEther} from "ethers";
import {walletProvider} from "./WalletSession.jsx";
import {ELYSIUM,VAULT_ABI} from "./elysium-mainnet.js";
import {buildRouterPolicyPlan,buildExistingRouterRenewal} from "./router-policy-plan.js";
import {sendActivationStep,confirmedActivationReceipt,activationEvents,verifySubmittedActivation,recoverObservedRenewal} from "./router-activation.js";
export default function RouterPolicyPreview({agentId,owner}){
 const [max,M]=useState("0.00001"),[daily,D]=useState(String(agentId)==="2"?"0.00001":"0.00003"),[total,T]=useState(String(agentId)==="2"?"0.00001":"0.0001"),[hours,H]=useState("24"),[recipients,R]=useState(String(agentId)==="2"?"1":""),[review,Q]=useState(null),[busy,B]=useState(false),[error,E]=useState("");
 const [gasEnabled,G]=useState(false),[bounty,GB]=useState("0.000005"),[gasTotal,GT]=useState("0.00002"),[gasFunding,GF]=useState("0.00001");
 const [step,S]=useState(0),[submitted,X]=useState(null),[blocked,K]=useState(false);
 const [recoveryHash,RH]=useState(""),[observed,O]=useState(false);
 const activationEnabled=import.meta.env.VITE_VERION_ROUTER_ACTIVATION_ENABLED==="true";
 if(import.meta.env.VITE_VERION_ROUTER_PREVIEW_ENABLED!=="true")return null;
 async function inspect(){
  B(true);Q(null);E("");S(0);X(null);O(false);
  try{
   const eth=walletProvider(),router=getAddress(import.meta.env.VITE_VERION_ROUTER_ADDRESS),verifier=getAddress(import.meta.env.VITE_VERION_ROUTER_VERIFIER),hash=import.meta.env.VITE_VERION_ROUTER_CODE_HASH;
   if(!eth||!/^0x[0-9a-f]{64}$/i.test(hash||""))throw Error("Router preview configuration unavailable");
   const [account]=await eth.request({method:"eth_accounts"});if(!account||getAddress(account)!==getAddress(owner))throw Error("Connect the owner wallet");
   const p=new BrowserProvider(eth);if((await p.getNetwork()).chainId!==4663n)throw Error("Connect Robinhood Chain");
   const block=await p.getBlock("latest"),at={blockTag:block.number},code=await p.getCode(router,block.number);
   if(code==="0x"||keccak256(code).toLowerCase()!==hash.toLowerCase())throw Error("Unverified router code");
   const v=new Contract(ELYSIUM.vault,VAULT_ABI,p),r=new Contract(router,["function vault() view returns(address)","function gasBalances(uint256) view returns(uint256)","function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function policy(uint256) view returns(tuple(address owner,tuple(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256 epoch,uint256 spentTotal,uint256 spentToday,uint256 day))"],p);
   if(getAddress(await r.vault(at))!==getAddress(ELYSIUM.vault))throw Error("Router vault mismatch");
   const agent=await v.agents(agentId,at);if(getAddress(agent.owner)!==getAddress(owner))throw Error("Owner mismatch");
   const recovering=recoveryHash.trim()!=="";
   const receipt=recovering?await confirmedActivationReceipt(p,recoveryHash.trim()):null;
   const configured=receipt?activationEvents(receipt,router,"PolicyConfigured"):null;
   if(receipt&&(configured.length!==1||configured[0].payer!==BigInt(agentId)||configured[0].epoch<1n))throw Error("Receipt is not this agent's policy configuration");
   const plan=buildRouterPolicyPlan({agentId:String(agentId),owner,router,vault:ELYSIUM.vault,verifier,max,daily,total,hours:Number(hours),recipients:recipients.split(",").map(x=>x.trim()).filter(Boolean),chainId:4663n,blockTimestamp:receipt?Number(configured[0].expiresAt)-Number(hours)*3600:block.timestamp,...(gasEnabled?{gas:{relayer:import.meta.env.VITE_VERION_ROUTER_RELAYER,bounty,total:gasTotal,funding:gasFunding}}:{})});
   const escrow=await r.gasBalances(agentId,at),policy=await r.policy(agentId,at),gasPolicy=await r.gasPolicies(agentId,at),gasBalanceWei=String(escrow),expectedEpoch=String(policy.epoch);
   for(const id of plan.workers)if(getAddress((await v.agents(id,at)).owner)===ZeroAddress)throw Error("Recipient does not exist");
   if((await p.getBlock(block.number))?.hash!==block.hash)throw Error("Chain changed; review again");
   if(receipt){
    const previous=String(configured[0].epoch-1n),baseline=String(await r.gasBalances(agentId,{blockTag:receipt.blockNumber-1}));
    if(String(agentId)==="2"&&!gasEnabled&&getAddress(agent.operator)===router){
     const prior=await p.getBlock(receipt.blockNumber-1),priorAt={blockTag:prior.number};
     const [oldAgent,oldPolicy,oldGas,oldEscrow]=await Promise.all([v.agents(agentId,priorAt),r.policy(agentId,priorAt),r.gasPolicies(agentId,priorAt),r.gasBalances(agentId,priorAt)]);
     if((await p.getBlock(prior.number))?.hash!==prior.hash)throw Error("Prior block changed");
     const recovered=buildExistingRouterRenewal({plan,agent:oldAgent,policy:oldPolicy,gasPolicy:oldGas,escrow:oldEscrow,timestamp:prior.timestamp});
     if(recovered.expectedEpoch!==previous||recovered.gasBalanceWei!==baseline)throw Error("Prior renewal state mismatch");
     await recoverObservedRenewal({provider:p,plan:recovered,expectedEpoch:previous,hash:recoveryHash.trim(),codeHash:hash});
     Q(recovered);O(true);S(recovered.transactions.length);X(recoveryHash.trim());
    }else{
     const recovered={...plan,currentOperator:agent.operator,gasBalanceWei:baseline,expectedEpoch:previous};
     await verifySubmittedActivation({provider:p,plan:recovered,step:0,expectedEpoch:previous,hash:recoveryHash.trim(),codeHash:hash});
     Q(recovered);S(1);X(recoveryHash.trim());
    }
   }else if(getAddress(agent.operator)===router){Q(buildExistingRouterRenewal({plan,agent,policy,gasPolicy,escrow,timestamp:block.timestamp}));}else Q({...plan,currentOperator:agent.operator,gasBalanceWei,expectedEpoch});
  }catch(e){E(e?.shortMessage?"Router preview unavailable":e?.message||"Router preview unavailable");}finally{B(false);}
 }
 async function activate(){
  if(!activationEnabled||busy||blocked||!review||step>=review.transactions.length)return;
  B(true);E("");let sent=false;
  try{
   const eth=walletProvider(),provider=new BrowserProvider(eth);
   await sendActivationStep({provider,eth,plan:review,codeHash:import.meta.env.VITE_VERION_ROUTER_CODE_HASH,step,expectedEpoch:review.expectedEpoch,onSubmitted:hash=>{sent=true;X(hash);}});
   S(step+1);
  }catch(e){
   if(sent)K(true);
   E(sent?"Transaction submitted but not verified. Inspect its hash before taking further action.":e?.shortMessage||e?.message||"Activation failed");
  }finally{B(false);}
 }
 async function resume(){
  if(busy||!blocked||!review||!submitted)return;
  B(true);E("");
  try{const provider=new BrowserProvider(walletProvider());if(review.mode==="existing_router_renewal"){await recoverObservedRenewal({provider,plan:review,expectedEpoch:review.expectedEpoch,hash:submitted,codeHash:import.meta.env.VITE_VERION_ROUTER_CODE_HASH});O(true);}else await verifySubmittedActivation({provider,plan:review,step,expectedEpoch:review.expectedEpoch,hash:submitted,codeHash:import.meta.env.VITE_VERION_ROUTER_CODE_HASH});S(step+1);K(false);}
  catch(e){E(e?.message||"Receipt verification failed");}finally{B(false);}
 }
 const locked=busy||blocked||step>0;
 const field=(label,value,set)=><label>{label}<input disabled={locked} value={value} onChange={e=>{set(e.target.value);Q(null);}}/></label>;
 return <section className="my-agent-panel"><h2>Shared settlement</h2><p>Use a shared router instead of a dedicated wallet. The owner chooses exact payment limits and approved recipients. Review the policy first. Each activation step requires a separate owner wallet approval.</p><div className="market-form">{field("Maximum per payment (ETH)",max,M)}{field("Daily limit (ETH)",daily,D)}{field("Total authorization (ETH)",total,T)}{field("Duration (hours, 1–168)",hours,H)}{field("Approved recipient agent IDs, comma separated",recipients,R)}<label><input type="checkbox" disabled={locked} checked={gasEnabled} onChange={e=>{G(e.target.checked);Q(null);}}/> Fund agent gas separately</label>{gasEnabled&&<>{field("Fixed bounty per successful job (ETH)",bounty,GB)}{field("Total gas authorization (ETH)",gasTotal,GT)}{field("Initial gas escrow deposit (ETH)",gasFunding,GF)}<p>The relayer advances network gas and earns the fixed bounty only after a successful settlement. Unused escrow remains owner-withdrawable. This is not an exact network fee estimate.</p></>}<label>Recover existing policy transaction (optional)<input disabled={locked} value={recoveryHash} onChange={e=>{RH(e.target.value);Q(null);}} placeholder="0x transaction hash"/></label><button disabled={locked} onClick={inspect}>{busy?"Checking…":"Review shared settlement policy"}</button>{review&&<dl className="nevo-facts"><dt>Current operator</dt><dd>{review.currentOperator}</dd><dt>Proposed router</dt><dd>{review.router}</dd><dt>Verifier</dt><dd>{review.verifier}</dd><dt>Approved recipients</dt><dd>{review.workers.join(", ")}</dd><dt>Expires</dt><dd>{new Date(review.expiresAt*1000).toLocaleString()}</dd><dt>Existing gas escrow</dt><dd>{formatEther(review.gasBalanceWei)} ETH</dd>{review.gasPlan&&<><dt>Designated relayer</dt><dd>{review.gasPlan.relayer}</dd><dt>Fixed success bounty</dt><dd>{formatEther(review.gasPlan.bountyWei)} ETH</dd><dt>Gas authorization cap</dt><dd>{formatEther(review.gasPlan.totalWei)} ETH</dd><dt>Proposed escrow deposit</dt><dd>{formatEther(review.gasPlan.fundingWei)} ETH</dd></>}<dt>Required owner transactions</dt><dd>{review.transactions.length} · {review.mode==="existing_router_renewal"?"renew revoked or expired router policy only; vault operator and escrow unchanged":review.gasPlan?"configure router, fund gas escrow, authorize router in vault":"configure router, then authorize router in vault"}</dd><dt>Status</dt><dd>{observed?"Router policy observed on-chain · no further transaction required":step===review.transactions.length?"Activation transactions confirmed":step>0?"Partially configured":submitted?"Submitted · receipt verification required":"Review only · no transaction sent"}</dd></dl>}
 {review&&activationEnabled&&<div><p>{review.mode==="existing_router_renewal"?"Renewal starts a new policy epoch with the reviewed caps and recipient. The owner must approve it; the router policy is not a job-specific payment authorization. Vault operator unchanged. No escrow deposit.":"Changing the vault operator grants the reviewed router permission to settle within your chosen limits."} Network fees are additional. Do not reload or retry an uncertain transaction.</p>{step<review.transactions.length&&<button disabled={busy||blocked} onClick={activate}>{busy?"Awaiting wallet or confirmations…":step===0?"Approve router policy":review.gasPlan&&step===1?"Fund gas escrow":"Authorize router in vault"}</button>}{submitted&&<p>Last submitted transaction: <code>{submitted}</code></p>}{blocked&&<><p>Activation paused: verify the submitted transaction on chain before resuming.</p><button disabled={busy} onClick={resume}>Verify receipt and resume</button></>}</div>}{error&&<p role="status">{error}</p>}</div></section>;
}
