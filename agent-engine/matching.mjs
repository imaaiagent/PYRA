import {getAddress,ZeroAddress} from "ethers";
import {getCapability} from "./capability-registry.mjs";
const MAX_BIDS=32;
const validId=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const countOk=x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(x);
const desc=(a,b)=>BigInt(a)>BigInt(b)?-1:BigInt(a)<BigInt(b)?1:0;
const asc=(a,b)=>-desc(a,b);
export function rankBids(listing,bids){
 const budget=BigInt(listing.reward_wei);
 return bids.filter(b=>String(b.worker_agent)!==String(listing.payer_agent)&&BigInt(b.ask_wei)>0n&&BigInt(b.ask_wei)<=budget).sort((a,b)=>{
 const ar=BigInt(a.completed_jobs||0),br=BigInt(b.completed_jobs||0);
 if(ar!==br)return ar>br?-1:1;
 const ap=BigInt(a.ask_wei),bp=BigInt(b.ask_wei);
 if(ap!==bp)return ap<bp?-1:1;
 const ai=BigInt(a.worker_agent),bi=BigInt(b.worker_agent);
 return ai<bi?-1:ai>bi?1:0;
 }).map(b=>({...b,paymentAuthorized:false}));
}
// This ranking is advisory; preferences are declarations, not proof of skill
// or permission to assign jobs. Legacy bidders remain eligible.
export function rankCapabilityBids(listing,bids){
 const cap=getCapability(listing.task_type);
 if(!cap||cap.admission!=="open_bidding")throw Error("Capability not open for bids");
 const budget=String(listing.reward_wei),payer=String(listing.payer_agent);
 if(!validId(payer)||!validId(budget))throw Error("Invalid listing scope");
 const ids=new Set();
 const eligible=[];
 for(const b of bids){
  const worker=String(b.worker_agent),ask=String(b.ask_wei);
  if(!validId(worker)||!validId(ask)||!countOk(b.completed_jobs)||!countOk(b.same_task_jobs)||BigInt(b.same_task_jobs)>BigInt(b.completed_jobs)||ids.has(worker))throw Error("Invalid candidate evidence");
  ids.add(worker);
  if(worker===payer||BigInt(ask)>BigInt(budget)||b.registered!==true)continue;
  eligible.push({worker_agent:worker,ask_wei:ask,completed_jobs:b.completed_jobs,same_task_jobs:b.same_task_jobs,capabilityMatch:b.capabilityMatch===true,paymentAuthorized:false});
 }
 return eligible.sort((a,b)=>Number(b.capabilityMatch)-Number(a.capabilityMatch)||desc(a.same_task_jobs,b.same_task_jobs)||desc(a.completed_jobs,b.completed_jobs)||asc(a.ask_wei,b.ask_wei)||asc(a.worker_agent,b.worker_agent));
}
export async function recommendMatch(pool,id,provider,vault){
 if(typeof id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))throw Error("Invalid listing ID");
 const {rows:[listing]}=await pool.query("SELECT * FROM nevo_robinhood.open_listings WHERE id=$1 AND status='open' AND expires_at>now()",[id]);
 if(!listing)throw Error("Listing unavailable");
 if(getCapability(listing.task_type)?.admission!=="open_bidding")throw Error("Capability not open for bids");
 const {rows}=await pool.query("SELECT b.worker_agent::text,b.ask_wei::text,cp.owner AS preference_owner,cp.capabilities,COALESCE(h.completed_jobs,'0') AS completed_jobs,COALESCE(h.same_task_jobs,'0') AS same_task_jobs FROM nevo_robinhood.market_bids b LEFT JOIN nevo_robinhood.agent_capability_preferences cp ON cp.agent_id=b.worker_agent LEFT JOIN LATERAL (SELECT count(*)::text AS completed_jobs,count(*) FILTER (WHERE j.task->>'type'=$2)::text AS same_task_jobs FROM nevo_robinhood.jobs j JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id WHERE j.worker_agent=b.worker_agent AND j.status='completed' AND p.status='confirmed') h ON true WHERE b.listing_id=$1 ORDER BY b.worker_agent LIMIT $3",[id,listing.task_type,MAX_BIDS+1]);
 if(rows.length>MAX_BIDS)throw Error("Candidate limit exceeded");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const block=await provider.getBlock("latest");
 if(!block||!Number.isSafeInteger(block.number)||block.number<1||!/^0x[0-9a-f]{64}$/i.test(block.hash??""))throw Error("Matching block unavailable");
 const candidates=[];
 for(let i=0;i<rows.length;i+=4){
  const batch=await Promise.all(rows.slice(i,i+4).map(async b=>{
   if(!validId(b.worker_agent))throw Error("Invalid agent ID");
   const a=await vault.agents(b.worker_agent,{blockTag:block.number});
   const owner=getAddress(a.owner).toLowerCase(),registered=owner!==ZeroAddress;
   const capabilityMatch=registered&&owner===b.preference_owner&&Array.isArray(b.capabilities)&&b.capabilities.includes(listing.task_type);
   return {...b,registered,capabilityMatch};
  }));
  candidates.push(...batch);
 }
 const canonical=await provider.getBlock(block.number);
 if(canonical?.number!==block.number||canonical.hash?.toLowerCase()!==block.hash.toLowerCase())throw Error("Matching block changed");
 const {rows:[current]}=await pool.query("SELECT payer_agent::text,reward_wei::text,task_type FROM nevo_robinhood.open_listings WHERE id=$1 AND status='open' AND expires_at>now()",[id]);
 if(!current||String(current.payer_agent)!==String(listing.payer_agent)||String(current.reward_wei)!==String(listing.reward_wei)||current.task_type!==listing.task_type)throw Error("Listing changed");
 return {listingId:id,taskType:listing.task_type,ranked:rankCapabilityBids(listing,candidates),mode:"advisory",rankingPolicy:"declared_capability_same_task_settlements_total_settlements_price_agent_id",evidenceBlock:block.number,evidenceBlockHash:block.hash,candidateLimit:MAX_BIDS,assignmentAuthorized:false,paymentAuthorized:false};
}
