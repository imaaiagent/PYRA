import {Interface,getAddress,ZeroAddress,parseEther} from "ethers";
const routerAbi=new Interface(["function configure(uint256 payer,(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256[] workers)","function configureWithGas(uint256 payer,(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256[] workers,address relayer,uint256 bounty,uint256 totalGasLimit)","function fundGas(uint256 payer)"]);
const vaultAbi=new Interface(["function setPolicy(uint256 id,address operator,uint256 dailyLimit,uint256 maxPayment)"]);
const id=x=>{if(typeof x!=="string"||!/^[1-9][0-9]{0,77}$/.test(x)||BigInt(x)>=2n**256n)throw Error("Invalid agent ID");return x;};
const addr=x=>{const a=getAddress(x);if(a===ZeroAddress)throw Error("Invalid address");return a;};
const amount=x=>{if(typeof x!=="string"||x.length>24||! /^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/.test(x))throw Error("Enter a valid ETH amount");return parseEther(x);};
export function buildRouterPolicyPlan({agentId,owner,router,vault,verifier,max,daily,total,hours,recipients,chainId,blockTimestamp,gas}){
 agentId=id(agentId);owner=addr(owner);router=addr(router);vault=addr(vault);verifier=addr(verifier);
 if(chainId!==4663n||new Set([owner,router,vault,verifier]).size!==4||!Number.isSafeInteger(blockTimestamp)||blockTimestamp<=0||!Number.isSafeInteger(hours)||hours<1||hours>168)throw Error("Invalid router setup");
 const maxPayment=amount(max),dailyLimit=amount(daily),totalLimit=amount(total);
 if(maxPayment<=0n||maxPayment>parseEther("0.00001")||dailyLimit<maxPayment||dailyLimit>parseEther("0.00003")||totalLimit<dailyLimit||totalLimit>parseEther("0.0001"))throw Error("Limits exceed restricted router pilot caps");
 if(!Array.isArray(recipients)||!recipients.length||recipients.length>32)throw Error("Choose 1–32 approved recipient agents");
 const workers=recipients.map(id).sort((a,b)=>BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0);
 if(workers.includes(agentId)||new Set(workers).size!==workers.length)throw Error("Duplicate or self recipient");
 const expiresAt=blockTimestamp+hours*3600,terms=[verifier,maxPayment,dailyLimit,totalLimit,expiresAt];
 const authorize={to:vault,value:"0x0",data:vaultAbi.encodeFunctionData("setPolicy",[agentId,router,dailyLimit,maxPayment])};
 let transactions=[{to:router,value:"0x0",data:routerAbi.encodeFunctionData("configure",[agentId,terms,workers])},authorize],gasPlan=null;
 if(gas!==undefined){
  const relayer=addr(gas.relayer),bounty=amount(gas.bounty),gasTotal=amount(gas.total),funding=amount(gas.funding);
  if([owner,router,vault,verifier].includes(relayer)||bounty<=0n||bounty>parseEther("0.00001")||gasTotal<bounty||gasTotal>parseEther("0.0001")||funding<bounty||funding>gasTotal)throw Error("Invalid restricted gas policy");
  gasPlan={relayer,bountyWei:String(bounty),totalWei:String(gasTotal),fundingWei:String(funding),model:"fixed_success_bounty"};
  transactions=[{to:router,value:"0x0",data:routerAbi.encodeFunctionData("configureWithGas",[agentId,terms,workers,relayer,bounty,gasTotal])},{to:router,value:"0x"+funding.toString(16),data:routerAbi.encodeFunctionData("fundGas",[agentId])},authorize];
 }
 return {agentId,owner,router,vault,verifier,workers,max,daily,total,expiresAt,paymentAuthorized:false,gasPlan,transactions};
}

 // Restricted renewal of a revoked or expired Agent #2 policy on the existing router.
 // Existing vault allowance remains unchanged; no legacy bounty or funding.
 export function buildExistingRouterRenewal({plan,agent,policy,gasPolicy,escrow,timestamp}){
 const priorOwner=getAddress(policy.owner),revoked=priorOwner===ZeroAddress;
 const prior=policy.terms;
 const expiredSameScope=!revoked&&priorOwner===addr(plan.owner)&&
  typeof prior?.expiresAt==="bigint"&&prior.expiresAt>0n&&prior.expiresAt<=BigInt(timestamp)&&
  addr(prior.verifier)===addr(plan.verifier)&&prior.maxPayment===parseEther(plan.max)&&
  prior.dailyLimit===parseEther(plan.daily)&&prior.totalLimit===parseEther(plan.total);

 if(plan.agentId!=="2"||plan.workers.length!==1||plan.workers[0]!=="1"||plan.gasPlan||
 parseEther(plan.max)!==parseEther(plan.daily)||parseEther(plan.max)!==parseEther(plan.total)||
 plan.expiresAt-timestamp>86400||plan.expiresAt<=timestamp||
 addr(agent.owner)!==addr(plan.owner)||addr(agent.operator)!==addr(plan.router)||
 (!revoked&&!expiredSameScope)||policy.epoch<1n||
 getAddress(gasPolicy.relayer)!==ZeroAddress||gasPolicy.bounty!==0n||gasPolicy.totalLimit!==0n||gasPolicy.spent!==0n||
 escrow!==5000000000000n)throw Error("Existing-router renewal requires a revoked policy or an expired same-scope policy, one recipient, equal caps and disabled legacy gas");
 const amount=parseEther(plan.max),used=agent.day===BigInt(timestamp)/86400n?agent.spent:0n;
 if(agent.balance<amount||agent.maxPayment<amount||agent.dailyLimit<used+amount)throw Error("Existing vault allowance insufficient");
 return {...plan,mode:"existing_router_renewal",currentOperator:agent.operator,expectedEpoch:String(policy.epoch),gasBalanceWei:String(escrow),transactions:[plan.transactions[0]],paymentAuthorized:false};
 }
