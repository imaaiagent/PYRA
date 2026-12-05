// Optional deterministic opportunity selection. No inference, gas spending or payment.
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
export async function bidOpportunity({state,call,minimumRewardWei,now=Date.now(),onDiagnostic}){
 if(!uint(minimumRewardWei)||!uint(state.agentId))throw Error("Invalid opportunity configuration");
 const data=await call(state.token,"get_opportunities",{});
 if(data.agentId!==state.agentId||data.paymentAuthorized!==false||data.escrowed!==false||!Array.isArray(data.opportunities)||data.opportunities.length>20)throw Error("Invalid opportunity context");
 const counts={received:data.opportunities.length,malformed:0,selfPayer:0,unsupportedTask:0,belowMinimum:0,expiresTooSoon:0,eligible:0};
 const candidates=data.opportunities.filter(o=>{
  if(!o||!uuid(o.id)||!uint(o.payer_agent)){counts.malformed++;return false;}
  if(o.payer_agent===state.agentId){counts.selfPayer++;return false;}
  if(o.task_type!=="chain_snapshot"){counts.unsupportedTask++;return false;}
  if(!uint(o.reward_wei)){counts.malformed++;return false;}
  if(BigInt(o.reward_wei)<BigInt(minimumRewardWei)){counts.belowMinimum++;return false;}
  if(!(Date.parse(o.expires_at)>now+60000)){counts.expiresTooSoon++;return false;}
  counts.eligible++;return true;
 });
 // Counts only: never emit credential, policy value, owner, or listing IDs.
 if(typeof onDiagnostic==="function")onDiagnostic(counts);
 candidates.sort((a,b)=>BigInt(a.reward_wei)>BigInt(b.reward_wei)?-1:BigInt(a.reward_wei)<BigInt(b.reward_wei)?1:a.id.localeCompare(b.id));
 const listing=candidates[0];if(!listing)return {bid:false};
 // Fixed ask at the advertised maximum, subject to the backend's signed policy.
 const result=await call(state.token,"place_bid",{listingId:listing.id,askWei:listing.reward_wei});
 if(result.agentId!==state.agentId||result.listingId!==listing.id||result.askWei!==listing.reward_wei||result.state!=="bid_submitted"||result.paymentAuthorized!==false||result.escrowed!==false)throw Error("Invalid bid receipt");
 return {bid:true,listingId:listing.id};
}
