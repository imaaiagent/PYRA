import {getAddress,ZeroAddress} from "ethers";
const validId=id=>typeof id==="string"&&/^[1-9][0-9]{0,77}$/.test(id)&&BigInt(id)<2n**256n;
const uuid=id=>typeof id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
// Owner-scoped, bounded discovery. No writes, bidder, reservations, or signing.
export async function ownerJobDiscovery({pool,provider,vault,agentId,owner,runtime,now=Date.now()}){
 const base={agentId,mode:"advisory",biddingAuthorized:false,paymentAuthorized:false,candidates:[]};
 if(!validId(agentId)||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid agent or chain");
 owner=getAddress(owner).toLowerCase();
 const owned=async()=>{const a=await vault.agents(agentId);return getAddress(a.owner)!==ZeroAddress&&getAddress(a.owner).toLowerCase()===owner;};
 if(!await owned())throw Error("Current owner required");
 if(runtime?.config?.enabled!==true)return {...base,status:"runtime_inactive"};
 const {rows:[pref]}=await pool.query("SELECT capabilities FROM nevo_robinhood.agent_capability_preferences WHERE agent_id=$1 AND lower(owner)=$2",[agentId,owner]);
 if(!Array.isArray(pref?.capabilities)||!pref.capabilities.includes("chain_snapshot"))return {...base,status:"capability_required"};
 const {rows}=await pool.query("SELECT l.id,l.payer_agent::text,l.reward_wei::text,l.task_type,l.expires_at FROM nevo_robinhood.open_listings l WHERE l.status='open' AND l.expires_at>now() AND l.payer_agent<>$1 AND l.task_type='chain_snapshot' AND l.reward_wei>0 AND NOT EXISTS (SELECT 1 FROM nevo_robinhood.market_bids b WHERE b.listing_id=l.id AND b.worker_agent=$1) AND EXISTS (SELECT 1 FROM nevo_robinhood.agent_capability_preferences p WHERE p.agent_id=$1 AND lower(p.owner)=$2 AND p.capabilities ? 'chain_snapshot') ORDER BY l.created_at DESC,l.id LIMIT 10",[agentId,owner]);
 if(!await owned())throw Error("Current owner required");
 const candidates=rows.slice(0,10).filter(l=>uuid(l.id)&&validId(l.payer_agent)&&l.payer_agent!==agentId&&validId(l.reward_wei)&&l.task_type==="chain_snapshot"&&new Date(l.expires_at).getTime()>now).map(l=>({id:l.id,payerAgent:l.payer_agent,rewardWei:l.reward_wei,taskType:l.task_type,expiresAt:new Date(l.expires_at).toISOString(),funding:"not_verified"}));
 return {...base,status:candidates.length?"matches_found":"no_matches",candidates,checkedAt:new Date(now).toISOString()};
}
