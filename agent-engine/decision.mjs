// Advisory only: no signing, job creation, or payment authority.
const uint=(v)=>{if(typeof v!=="string"||!/^\d{1,78}$/.test(v))throw Error("Invalid integer");const n=BigInt(v);if(n>=2n**256n)throw Error("Integer overflow");return n;};
export function evaluateOpportunity(input){
 const reward=uint(input.rewardWei),cost=uint(input.costWei),minimum=uint(input.minProfitWei),balance=uint(input.payerBalanceWei),limit=uint(input.remainingLimitWei);
 const profit=reward-cost;
 const reasons=[];
 if(input.taskType!=="chain_snapshot")reasons.push("unsupported_task");
 if(reward===0n)reasons.push("zero_reward");
 if(profit<minimum)reasons.push("insufficient_profit");
 if(reward>balance)reasons.push("insufficient_payer_balance");
 if(reward>limit)reasons.push("spending_limit");
 return {decision:reasons.length?"reject":"recommend",reasons,rewardWei:reward.toString(),estimatedCostWei:cost.toString(),estimatedProfitWei:profit.toString(),mode:"advisory",paymentAuthorized:false};
}
