import {Contract,Interface,getAddress,keccak256,parseEther,ZeroAddress} from "ethers";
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
  if(addr(agent.operator)===addr(plan.router))throw Error("Revoke existing router authorization before configuring a new policy");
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
export async function sendActivationStep({provider,eth,plan,codeHash,step,expectedEpoch,onSubmitted}){
 await checkActivation({provider,plan,codeHash,step,expectedEpoch});
 const accounts=await eth.request({method:"eth_accounts"});
 if(!accounts[0]||addr(accounts[0])!==addr(plan.owner)||BigInt(await eth.request({method:"eth_chainId"}))!==4663n)throw Error("Owner wallet or network changed");
 const tx=plan.transactions[step];
 const hash=await eth.request({method:"eth_sendTransaction",params:[{from:plan.owner,...tx}]});
 onSubmitted?.(hash);
 const receipt=await provider.waitForTransaction(hash,12,180000);
 const actual=await provider.getTransaction(hash);
 if(!receipt||receipt.status!==1||!actual||actual.chainId!==4663n||addr(actual.from)!==addr(plan.owner)||addr(actual.to)!==addr(tx.to)||actual.data!==tx.data||actual.value!==BigInt(tx.value)||(await provider.getBlock(receipt.blockNumber))?.hash!==receipt.blockHash)throw Error("Activation receipt not verified; inspect transaction before retrying");
 return hash;
}
