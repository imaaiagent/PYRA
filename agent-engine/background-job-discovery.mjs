import {ownerJobDiscovery} from "./owner-job-discovery.mjs";
const base={mode:"advisory",biddingAuthorized:false,paymentAuthorized:false};
// One bounded round-robin page per tick. A broken agent cannot block later agents.
export async function runBackgroundDiscovery({pool,provider,vault,env=process.env,cursor="0",now=Date.now(),scan=ownerJobDiscovery}){
 if(env.BACKGROUND_JOB_DISCOVERY_ENABLED!=="true")return {...base,status:"disabled",nextCursor:cursor,scanned:0,recorded:0,failed:0};
 if(!/^(0|[1-9][0-9]{0,77})$/.test(cursor)||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid discovery cursor or chain");
 const {rows}=await pool.query("SELECT p.agent_id::text,lower(p.owner) AS owner,p.config,p.signature_expiry::text AS runtime_revision,c.revision AS capability_revision FROM nevo_robinhood.runtime_profiles p JOIN nevo_robinhood.agent_capability_preferences c ON c.agent_id=p.agent_id AND lower(p.owner)=c.owner WHERE p.config->>'enabled'='true' AND c.capabilities ? 'chain_snapshot' AND p.agent_id>$1 ORDER BY p.agent_id LIMIT 5",[cursor]);
 let recorded=0,failed=0;
 for(const p of rows){
  try{
   const result=await scan({pool,provider,vault,agentId:p.agent_id,owner:p.owner,runtime:{config:p.config},now});
   if(result.agentId!==p.agent_id||result.biddingAuthorized!==false||result.paymentAuthorized!==false||!["matches_found","no_matches"].includes(result.status)||!Array.isArray(result.candidates)||result.candidates.length>10)continue;
   const saved=await pool.query("INSERT INTO nevo_robinhood.owner_discovery_snapshots(agent_id,owner,runtime_revision,capability_revision,checked_at,candidate_count) SELECT p.agent_id,lower(p.owner),p.signature_expiry,c.revision,to_timestamp($5::double precision/1000),$6 FROM nevo_robinhood.runtime_profiles p JOIN nevo_robinhood.agent_capability_preferences c ON c.agent_id=p.agent_id AND c.owner=lower(p.owner) WHERE p.agent_id=$1 AND lower(p.owner)=$2 AND p.signature_expiry=$3 AND c.revision=$4 AND p.config->>'enabled'='true' AND c.capabilities ? 'chain_snapshot' ON CONFLICT(agent_id) DO UPDATE SET owner=excluded.owner,runtime_revision=excluded.runtime_revision,capability_revision=excluded.capability_revision,checked_at=excluded.checked_at,candidate_count=excluded.candidate_count WHERE owner_discovery_snapshots.checked_at<excluded.checked_at",[p.agent_id,p.owner,p.runtime_revision,p.capability_revision,now,result.candidates.length]);
   recorded+=saved.rowCount;
  }catch{failed++;}
 }
 return {...base,status:"scanned",nextCursor:rows.length===5?rows.at(-1).agent_id:"0",scanned:rows.length,recorded,failed};
}
// The calling owner-detail route separately checks current on-chain ownership before and after this read.
export async function readBackgroundDiscovery(pool,agentId,owner){
 const {rows:[r]}=await pool.query("SELECT s.checked_at,s.candidate_count FROM nevo_robinhood.owner_discovery_snapshots s JOIN nevo_robinhood.runtime_profiles p ON p.agent_id=s.agent_id AND lower(p.owner)=s.owner AND p.signature_expiry=s.runtime_revision JOIN nevo_robinhood.agent_capability_preferences c ON c.agent_id=s.agent_id AND c.owner=s.owner AND c.revision=s.capability_revision WHERE s.agent_id=$1 AND s.owner=$2 AND p.config->>'enabled'='true' AND c.capabilities ? 'chain_snapshot'",[agentId,owner]);
 return r?{...base,status:"recorded",checkedAt:new Date(r.checked_at).toISOString(),candidateCount:r.candidate_count}:null;
}
