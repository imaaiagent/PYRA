import {profiles} from "./scheduler.mjs";
import {evaluateOpportunity} from "./decision.mjs";
export async function discoverOpportunities({pool,provider,vault,worker,profile,costWei,now=Date.now()}){
 if(!/^[1-9][0-9]{0,77}$/.test(worker)||BigInt(worker)>=2n**256n||!profiles[profile])throw Error("Invalid discovery configuration");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const block=await provider.getBlock("latest");if(!block)throw Error("Missing block");
 const a=await vault.agents(worker,{blockTag:block.number});if(/^0x0{40}$/i.test(a.owner))throw Error("Unknown worker");
 const {rows}=await pool.query("SELECT id,payer_agent,reward_wei,task_type FROM nevo_robinhood.open_listings WHERE status='open' AND expires_at>now() AND payer_agent<>$1 ORDER BY created_at DESC LIMIT 10",[worker]);
 for(const l of rows){
 const payer=await vault.agents(l.payer_agent,{blockTag:block.number});
 const spent=payer.day===BigInt(block.timestamp)/86400n?payer.spent:0n;
 const remaining=payer.dailyLimit>spent?payer.dailyLimit-spent:0n;
 const limit=remaining<payer.maxPayment?remaining:payer.maxPayment;
 const result=evaluateOpportunity({taskType:l.task_type,rewardWei:l.reward_wei,costWei,minProfitWei:profiles[profile].minProfitWei,payerBalanceWei:payer.balance.toString(),remainingLimitWei:limit.toString()});
 if(/^0x0{40}$/i.test(payer.owner)){result.decision="reject";result.reasons.push("unknown_payer");}
 await pool.query("INSERT INTO nevo_robinhood.bid_recommendations(slot,listing_id,worker_agent,profile,report) VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT DO NOTHING",[Math.floor(now/300000),l.id,worker,profile,JSON.stringify({...result,block:block.number,proposedAskWei:l.reward_wei,costSource:"configured_estimate",paymentAuthorized:false})]);
 }
 return rows.length;
}
