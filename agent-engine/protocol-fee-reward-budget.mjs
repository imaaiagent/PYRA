import {Contract,getAddress} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const addr=x=>getAddress(x).toLowerCase();
const zero="0x"+"0".repeat(40);
const remaining=(cap,used)=>cap>=used?cap-used:0n;
// Read-only budget arithmetic; never renews an epoch or increases a limit.
export function assessFeeRewardBudget({reward,payer,worker,policy,gasPolicy,recipientAllowed,settled,head,expectedOwner}){
 if(typeof reward!=="bigint"||reward<=0n||!Number.isSafeInteger(head?.timestamp)||head.timestamp<=0||!Number.isSafeInteger(head.number)||!head.hash)throw Error("Budget observation invalid");
 const day=BigInt(Math.floor(head.timestamp/86400));
 const routerTotal=remaining(policy.terms.totalLimit,policy.spentTotal);
 const routerDaily=remaining(policy.terms.dailyLimit,policy.day===day?policy.spentToday:0n);
 const vaultDaily=remaining(payer.dailyLimit,payer.day===day?payer.spent:0n);
 const checks={ownerMatches:addr(payer.owner)===addr(expectedOwner)&&addr(policy.owner)===addr(expectedOwner)&&addr(expectedOwner)!==zero,operatorMatches:addr(payer.operator)===addr(d.router),recipientAllowed:recipientAllowed===true&&addr(worker.owner)!==zero,unsettled:settled===false,policyActive:policy.terms.expiresAt>BigInt(head.timestamp),legacyGasDisabled:addr(gasPolicy.relayer)===zero&&gasPolicy.bounty===0n,routerTotal:routerTotal>=reward,routerDaily:routerDaily>=reward,routerMax:policy.terms.maxPayment>=reward,vaultDaily:vaultDaily>=reward,vaultBalance:payer.balance>=reward,vaultMax:payer.maxPayment>=reward};
 return {status:Object.values(checks).every(Boolean)?"reward_budget_observed":"reward_budget_blocked",checks,blockers:Object.keys(checks).filter(k=>!checks[k]),routerTotalRemainingWei:String(routerTotal),routerDailyRemainingWei:String(routerDaily),vaultDailyRemainingWei:String(vaultDaily),epoch:String(policy.epoch),block:head.number,paymentAuthorized:false,broadcast:false};
}
export async function observeFeeRewardBudget({provider,candidate}){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const {head,typed,owner,contract:r}=candidate;
 if(addr(await r.getAddress())!==addr(d.router)||addr(await r.vault({blockTag:head.number}))!==addr(d.vault))throw Error("Router mismatch");
 const at={blockTag:head.number},m=typed.message;
 const v=new Contract(d.vault,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const g=new Contract(d.router,["function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)"],provider);
 const [payer,worker,policy,gasPolicy,recipientAllowed,settled]=await Promise.all([v.agents(m.payer,at),v.agents(m.worker,at),r.policy(m.payer,at),g.gasPolicies(m.payer,at),r.recipientAllowed(m.payer,m.epoch,m.worker,at),r.settled(m.jobId,at)]);
 if(String(policy.epoch)!==m.epoch||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getNetwork()).chainId!==4663n)throw Error("Budget observation changed");
 return assessFeeRewardBudget({reward:BigInt(m.reward),payer,worker,policy,gasPolicy,recipientAllowed,settled,head,expectedOwner:owner});
}
