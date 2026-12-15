import {Interface,getAddress,ZeroAddress,parseEther} from "ethers";
const routerAbi=new Interface(["function configure(uint256 payer,(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256[] workers)"]);
const vaultAbi=new Interface(["function setPolicy(uint256 id,address operator,uint256 dailyLimit,uint256 maxPayment)"]);
const id=x=>{if(typeof x!=="string"||!/^[1-9][0-9]{0,77}$/.test(x)||BigInt(x)>=2n**256n)throw Error("Invalid agent ID");return x;};
const addr=x=>{const a=getAddress(x);if(a===ZeroAddress)throw Error("Invalid address");return a;};
const amount=x=>{if(typeof x!=="string"||x.length>24||! /^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/.test(x))throw Error("Enter a valid ETH amount");return parseEther(x);};
export function buildRouterPolicyPlan({agentId,owner,router,vault,verifier,max,daily,total,hours,recipients,chainId,blockTimestamp}){
 agentId=id(agentId);owner=addr(owner);router=addr(router);vault=addr(vault);verifier=addr(verifier);
 if(chainId!==4663n||new Set([owner,router,vault,verifier]).size!==4||!Number.isSafeInteger(blockTimestamp)||blockTimestamp<=0||!Number.isSafeInteger(hours)||hours<1||hours>168)throw Error("Invalid router setup");
 const maxPayment=amount(max),dailyLimit=amount(daily),totalLimit=amount(total);
 if(maxPayment<=0n||maxPayment>parseEther("0.00001")||dailyLimit<maxPayment||dailyLimit>parseEther("0.00003")||totalLimit<dailyLimit||totalLimit>parseEther("0.0001"))throw Error("Limits exceed restricted router pilot caps");
 if(!Array.isArray(recipients)||!recipients.length||recipients.length>32)throw Error("Choose 1–32 approved recipient agents");
 const workers=recipients.map(id).sort((a,b)=>BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0);
 if(workers.includes(agentId)||new Set(workers).size!==workers.length)throw Error("Duplicate or self recipient");
 const expiresAt=blockTimestamp+hours*3600,terms=[verifier,maxPayment,dailyLimit,totalLimit,expiresAt];
 return {agentId,owner,router,vault,verifier,workers,max,daily,total,expiresAt,paymentAuthorized:false,transactions:[{to:router,value:"0x0",data:routerAbi.encodeFunctionData("configure",[agentId,terms,workers])},{to:vault,value:"0x0",data:vaultAbi.encodeFunctionData("setPolicy",[agentId,router,dailyLimit,maxPayment])}]};
}
