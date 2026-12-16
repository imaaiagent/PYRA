import {Contract,Interface,getAddress,keccak256,parseEther,ZeroAddress} from "ethers";
import {buildExistingRouterRenewal} from "./router-policy-plan.js";
import {VAULT_ABI} from "./elysium-mainnet.js";
const routerAbi=["function vault() view returns(address)","function policy(uint256) view returns(tuple(address owner,tuple(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256 epoch,uint256 spentTotal,uint256 spentToday,uint256 day))","function recipientAllowed(uint256,uint256,uint256) view returns(bool)","function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function gasBalances(uint256) view returns(uint256)"];
const addr=x=>getAddress(x);
export async function checkActivation({provider,plan,codeHash,step,expectedEpoch}){
 if(!Number.isInteger(step)||step<0||step>=plan.transactions.length||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid activation step or network");
 const head=await provider.getBlock("latest");
 if(!head?.hash||head.timestamp>=plan.expiresAt)throw Error("Review expired");
 const at={blockTag:head.number},v=new Contract(plan.vault,VAULT_ABI,provider),r=new Contract(plan.router,routerAbi,provider);
 if(keccak256(await provider.getCode(plan.router,head.number))!==codeHash.toLowerCase()||addr(await r.vault(at))!==addr(plan.vault))throw Error("Router identity changed");
 const agent=await v.agents(plan.agentId,at);
 if(addr(agent.owner)!==addr(plan.owner)||addr(agent.operator)!==addr(plan.currentOperator))throw Error("Owner or operator changed");
 const p=await r.policy(plan.agentId,at);
 if(step===0){
  if(String(p.epoch)!==String(expectedEpoch))throw Error("Policy changed; review again");
  if(plan.mode==="existing_router_renewal"){
   const checked=buildExistingRouterRenewal({plan,agent,policy:p,gasPolicy:await r.gasPolicies(plan.agentId,at),escrow:await r.gasBalances(plan.agentId,at),timestamp:head.timestamp});
   if(checked.expectedEpoch!==String(expectedEpoch)||plan.transactions.length!==1||JSON.stringify(checked.transactions)!==JSON.stringify(plan.transactions))throw Error("Renewal review changed");
  }else if(addr(agent.operator)===addr(plan.router))throw Error("Revoke existing router authorization before configuring a new policy");
 }else{
  const t=p.terms;
  if(BigInt(p.epoch)!==BigInt(expectedEpoch)+1n||addr(p.owner)!==addr(plan.owner)||addr(t.verifier)!==addr(plan.verifier)||t.maxPayment!==parseEther(plan.max)||t.dailyLimit!==parseEther(plan.daily)||t.totalLimit!==parseEther(plan.total)||t.expiresAt!==BigInt(plan.expiresAt)||p.spentTotal!==0n)throw Error("Configured policy differs from review");
  for(const worker of plan.workers)if(!await r.recipientAllowed(plan.agentId,p.epoch,worker,at))throw Error("Recipient policy changed");
  const g=await r.gasPolicies(plan.agentId,at);
  if(plan.gasPlan){
   if(addr(g.relayer)!==addr(plan.gasPlan.relayer)||g.bounty!==BigInt(plan.gasPlan.bountyWei)||g.totalLimit!==BigInt(plan.gasPlan.totalWei)||g.spent!==0n)throw Error("Gas policy changed");
   const balance=await r.gasBalances(plan.agentId,at),initial=BigInt(plan.gasBalanceWei);
   if(balance!==(step===1?initial:initial+BigInt(plan.gasPlan.fundingWei)))throw Error("Escrow balance changed; inspect on chain");
  }else if(addr(g.relayer)!==ZeroAddress)throw Error("Unexpected gas policy");
 }
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Chain changed");
}

const events=new Interface([
 "event PolicyConfigured(uint256 indexed payer,uint256 indexed epoch,address indexed verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt)",
 "event RecipientAllowed(uint256 indexed payer,uint256 indexed epoch,uint256 indexed worker)",
 "event GasPolicyConfigured(uint256 indexed payer,uint256 indexed epoch,address indexed relayer,uint256 bounty,uint256 totalLimit)",
 "event GasFunded(uint256 indexed payer,address indexed sender,uint256 amount)",
 "event PolicyChanged(uint256 indexed id,address operator,uint256 dailyLimit,uint256 maxPayment)"
]);
export function activationEvents(receipt,address,name){
 return receipt.logs.filter(l=>addr(l.address)===addr(address)).flatMap(l=>{try{const p=events.parseLog(l);return p?.name===name?[p.args]:[];}catch{return [];}});
}
export function verifyActivationEvents({receipt,plan,step,expectedEpoch}){
 const one=(address,name)=>{const rows=activationEvents(receipt,address,name);if(rows.length!==1)throw Error("Expected exactly one "+name+" event");return rows[0];};
 const payer=BigInt(plan.agentId),epoch=BigInt(expectedEpoch)+1n;
 if(step===0){
  const p=one(plan.router,"PolicyConfigured");
  if(p.payer!==payer||p.epoch!==epoch||addr(p.verifier)!==addr(plan.verifier)||p.maxPayment!==parseEther(plan.max)||p.dailyLimit!==parseEther(plan.daily)||p.totalLimit!==parseEther(plan.total)||p.expiresAt!==BigInt(plan.expiresAt))throw Error("Policy event mismatch");
  const recipients=activationEvents(receipt,plan.router,"RecipientAllowed");
  if(recipients.length!==plan.workers.length||recipients.some((r,i)=>r.payer!==payer||r.epoch!==epoch||r.worker!==BigInt(plan.workers[i])))throw Error("Recipient event mismatch");
  if(plan.gasPlan){const g=one(plan.router,"GasPolicyConfigured");if(g.payer!==payer||g.epoch!==epoch||addr(g.relayer)!==addr(plan.gasPlan.relayer)||g.bounty!==BigInt(plan.gasPlan.bountyWei)||g.totalLimit!==BigInt(plan.gasPlan.totalWei))throw Error("Gas policy event mismatch");}
  else if(activationEvents(receipt,plan.router,"GasPolicyConfigured").length)throw Error("Unexpected gas policy");
 }else if(plan.gasPlan&&step===1){
  const g=one(plan.router,"GasFunded");if(g.payer!==payer||addr(g.sender)!==addr(plan.owner)||g.amount!==BigInt(plan.gasPlan.fundingWei))throw Error("Gas deposit event mismatch");
 }else{
  const p=one(plan.vault,"PolicyChanged");if(p.id!==payer||addr(p.operator)!==addr(plan.router)||p.dailyLimit!==parseEther(plan.daily)||p.maxPayment!==parseEther(plan.max))throw Error("Vault policy event mismatch");
 }
}
export async function confirmedActivationReceipt(provider,hash){
 if(!/^0x[0-9a-f]{64}$/i.test(hash)||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid receipt or network");
 const receipt=await provider.getTransactionReceipt(hash);
 if(!receipt||receipt.status!==1||(await provider.getBlockNumber())-receipt.blockNumber+1<12||(await provider.getBlock(receipt.blockNumber))?.hash!==receipt.blockHash)throw Error("Receipt not successful and canonical with 12 confirmations");
 return receipt;
}
export async function verifySubmittedActivation({provider,plan,step,expectedEpoch,hash,codeHash}){
 const receipt=await confirmedActivationReceipt(provider,hash);
 const actual=await provider.getTransaction(hash);
 const expected=plan.transactions[step];
 if(!actual||!expected||actual.hash!==hash||receipt.hash!==hash||actual.blockHash!==receipt.blockHash||actual.chainId!==4663n||addr(actual.from)!==addr(plan.owner)||addr(actual.to)!==addr(expected.to)||actual.data!==expected.data||actual.value!==BigInt(expected.value))throw Error("Owner transaction mismatch");
 if(keccak256(await provider.getCode(plan.router,receipt.blockNumber))!==codeHash.toLowerCase())throw Error("Receipt router identity mismatch");
 verifyActivationEvents({receipt,plan,step,expectedEpoch});
 if(plan.mode==="existing_router_renewal"){
  await verifyRenewalState({provider,plan,expectedEpoch,codeHash});
 }else if(step+1<plan.transactions.length)await checkActivation({provider,plan,codeHash,step:step+1,expectedEpoch});
 else{
  const v=new Contract(plan.vault,VAULT_ABI,provider),agent=await v.agents(plan.agentId);
  if(addr(agent.owner)!==addr(plan.owner)||addr(agent.operator)!==addr(plan.router)||agent.dailyLimit!==parseEther(plan.daily)||agent.maxPayment!==parseEther(plan.max))throw Error("Vault authorization state mismatch");
 }
 return hash;
}

export async function sendActivationStep({provider,eth,plan,codeHash,step,expectedEpoch,onSubmitted}){
 await checkActivation({provider,plan,codeHash,step,expectedEpoch});
 const accounts=await eth.request({method:"eth_accounts"});
 if(!accounts[0]||addr(accounts[0])!==addr(plan.owner)||BigInt(await eth.request({method:"eth_chainId"}))!==4663n)throw Error("Owner wallet or network changed");
 const tx=plan.transactions[step];
 const hash=await eth.request({method:"eth_sendTransaction",params:[{from:plan.owner,...tx}]});
 onSubmitted?.(hash);
 await provider.waitForTransaction(hash,12,180000);
 return verifySubmittedActivation({provider,plan,step,expectedEpoch,hash,codeHash});
}

async function verifyRenewalState({provider,plan,expectedEpoch,codeHash}){
  const head=await provider.getBlock("latest"),at={blockTag:head.number},v=new Contract(plan.vault,VAULT_ABI,provider),r=new Contract(plan.router,routerAbi,provider);
  if(!head?.hash||head.timestamp>=plan.expiresAt||keccak256(await provider.getCode(plan.router,head.number))!==codeHash.toLowerCase()||addr(await r.vault(at))!==addr(plan.vault))throw Error("Renewal no longer active or router changed");
  const [a,p,g,escrow]=await Promise.all([v.agents(plan.agentId,at),r.policy(plan.agentId,at),r.gasPolicies(plan.agentId,at),r.gasBalances(plan.agentId,at)]);
  const t=p.terms,amount=parseEther(plan.max);
  if(addr(a.owner)!==addr(plan.owner)||addr(a.operator)!==addr(plan.router)||a.maxPayment<amount||a.dailyLimit<amount||
   p.epoch!==BigInt(expectedEpoch)+1n||addr(p.owner)!==addr(plan.owner)||addr(t.verifier)!==addr(plan.verifier)||
   t.maxPayment!==amount||t.dailyLimit!==parseEther(plan.daily)||t.totalLimit!==parseEther(plan.total)||t.expiresAt!==BigInt(plan.expiresAt)||
   p.spentTotal!==0n||addr(g.relayer)!==ZeroAddress||g.bounty!==0n||g.totalLimit!==0n||g.spent!==0n||escrow!==BigInt(plan.gasBalanceWei)||
   !await r.recipientAllowed(plan.agentId,p.epoch,"1",at)||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Renewal state differs from review");
}
// Explicit read-only recovery of an observed router effect, not verification
// of an intermediary's calldata. Never grants permission to submit another step.
export function verifyRenewalReceiptEffect({plan,expectedEpoch,hash,actual,receipt}){
 if(plan.mode!=="existing_router_renewal"||plan.agentId!=="2"||plan.transactions.length!==1||plan.gasPlan||plan.workers.length!==1||plan.workers[0]!=="1"||
 !actual||receipt?.status!==1||actual.hash!==hash||receipt.hash!==hash||actual.blockHash!==receipt.blockHash||actual.chainId!==4663n||addr(actual.from)!==addr(plan.owner)||actual.value!==0n)throw Error("Renewal receipt identity mismatch");
 verifyActivationEvents({receipt,plan,step:0,expectedEpoch});
 return {status:"router_effect_observed",directTransactionMatches:addr(actual.to)===addr(plan.router)&&actual.data===plan.transactions[0].data,paymentAuthorized:false};
}
export async function recoverObservedRenewal({provider,plan,expectedEpoch,hash,codeHash}){
 const receipt=await confirmedActivationReceipt(provider,hash),actual=await provider.getTransaction(hash);
 const observed=verifyRenewalReceiptEffect({plan,expectedEpoch,hash,actual,receipt});
 if(keccak256(await provider.getCode(plan.router,receipt.blockNumber))!==codeHash.toLowerCase())throw Error("Receipt router identity mismatch");
 await verifyRenewalState({provider,plan,expectedEpoch,codeHash});
 if((await provider.getBlock(receipt.blockNumber))?.hash!==receipt.blockHash)throw Error("Receipt block changed");
 return observed;
}
