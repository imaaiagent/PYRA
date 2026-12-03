// Optional deterministic opportunity selection. No inference, gas spending or payment.
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
export async function bidOpportunity({state,call,minimumRewardWei,now=Date.now()}){
 if(!uint(minimumRewardWei)||!uint(state.agentId))throw Error("Invalid opportunity configuration");
 const data=await call(state.token,"get_opportunities",{});
 if(data.agentId!==state.agentId||data.paymentAuthorized!==false||data.escrowed!==false||!Array.isArray(data.opportunities)||data.opportunities.length>20)throw Error("Invalid opportunity context");
 const candidates=data.opportunities.filter(o=>o&&uuid(o.id)&&uint(o.payer_agent)&&o.payer_agent!==state.agentId&&o.task_type==="chain_snapshot"&&uint(o.reward_wei)&&BigInt(o.reward_wei)>=BigInt(minimumRewardWei)&&Date.parse(o.expires_at)>now+60000);
 candidates.sort((a,b)=>BigInt(a.reward_wei)>BigInt(b.reward_wei)?-1:BigInt(a.reward_wei)<BigInt(b.reward_wei)?1:a.id.localeCompare(b.id));
 const listing=candidates[0];if(!listing)return {bid:false};
 // Fixed ask at the advertised maximum, subject to the backend's signed policy.
 const result=await call(state.token,"place_bid",{listingId:listing.id,askWei:listing.reward_wei});
 if(result.agentId!==state.agentId||result.listingId!==listing.id||result.askWei!==listing.reward_wei||result.state!=="bid_submitted"||result.paymentAuthorized!==false||result.escrowed!==false)throw Error("Invalid bid receipt");
 return {bid:true,listingId:listing.id};
}
