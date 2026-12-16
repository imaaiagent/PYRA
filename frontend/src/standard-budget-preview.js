import {parseEther} from "ethers";
function eth(s){
 if(typeof s!=="string"||!/^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,18})?$/.test(s))throw Error("Enter positive ETH amounts with up to 18 decimals.");
 const n=parseEther(s);if(n<=0n)throw Error("Limits must be positive.");return n;
}
function count(s,max){if(typeof s!=="string"||!/^[1-9][0-9]{0,2}$/.test(s)||Number(s)>max)throw Error("Invalid duration or job count.");return Number(s);}
export function previewStandardBudget({agentId,maxReward,dailyReward,totalReward,maxGas,dailyGas,totalGas,maxJobs,hours,workers,balanceWei}){
 if(!/^[1-9][0-9]{0,77}$/.test(agentId||"")||BigInt(agentId)>=2n**256n)throw Error("Invalid agent.");
 const r=[maxReward,dailyReward,totalReward].map(eth),g=[maxGas,dailyGas,totalGas].map(eth);
 if(r[0]>r[1]||r[1]>r[2]||g[0]>g[1]||g[1]>g[2])throw Error("Per-job limit must not exceed daily limit, and daily limit must not exceed total limit.");
 const ids=workers.split(",").map(x=>x.trim());
 if(ids.length<1||ids.length>32||ids.some(x=>!/^[1-9][0-9]{0,77}$/.test(x)||BigInt(x)>=2n**256n||x===agentId)||new Set(ids).size!==ids.length)throw Error("Enter 1–32 unique recipient agent IDs, excluding this agent.");
 ids.sort((a,b)=>BigInt(a)<BigInt(b)?-1:1);
 const durationHours=count(hours,168),jobs=count(maxJobs,100);
 if(typeof balanceWei!=="string"||!/^\d+$/.test(balanceWei))throw Error("Vault balance unavailable.");
 return {workers:ids,durationHours,maxJobs:jobs,maxRewardWei:String(r[0]),dailyRewardWei:String(r[1]),totalRewardWei:String(r[2]),maxGasWei:String(g[0]),dailyGasWei:String(g[1]),totalGasWei:String(g[2]),vaultBalanceWei:balanceWei,additionalVaultFundingWei:String(r[2]>BigInt(balanceWei)?r[2]-BigInt(balanceWei):0n),gasFundingTargetWei:String(g[2]),combinedLimitWei:String(r[2]+g[2]),status:"preview_only",paymentAuthorized:false,broadcast:false};
}
