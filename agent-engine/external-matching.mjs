import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {randomUUID,createHash} from "node:crypto";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
const uint=v=>{if(typeof v!=="string"||!/^[1-9][0-9]{0,77}$/.test(v)||BigInt(v)>=2n**256n)throw Error("Invalid integer");return v;};
const uuid=v=>{if(typeof v!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))throw Error("Invalid listing");return v;};
const enabled=e=>e.EXTERNAL_AGENT_ENABLED==="true"&&e.EXTERNAL_AUTONOMY_ENABLED==="true"&&e.EXTERNAL_MATCHING_ENABLED==="true";
async function tx(pool,fn){const c=await pool.connect();try{await c.query("BEGIN");const r=await fn(c);await c.query("COMMIT");return r;}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}}
export function matchPolicyMessage(b){
 uint(b.agentId);uint(b.maxRewardWei);uint(b.dailyBudgetWei);
 if(typeof b.enabled!=="boolean"||!Number.isSafeInteger(b.maxMatches)||b.maxMatches<0||b.maxMatches>20||BigInt(b.dailyBudgetWei)<BigInt(b.maxRewardWei)||!Number.isSafeInteger(b.expiresAt)||(!b.enabled&&b.maxMatches!==0))throw Error("Invalid matching policy");
 return ["NEVOCOPS delegated assignment v1","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Payer: "+b.agentId,"Enabled: "+b.enabled,"Maximum matches per UTC day: "+b.maxMatches,"Maximum reward wei: "+b.maxRewardWei,"Daily promised reward wei: "+b.dailyBudgetWei,"Signature expiry: "+b.expiresAt,"Existing chain snapshot listings only. Persistent until revoked. No escrow, payment or withdrawal authority."].join("\n");
}
export async function configureMatching({pool,provider,vault,input,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(input.enabled&&!enabled(env))throw Error("Matching disabled");
 const message=matchPolicyMessage(input);
 if(input.expiresAt<=now||input.expiresAt>now+300)throw Error("Invalid expiry");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const owner=getAddress(verifyMessage(message,input.signature)).toLowerCase();
 if(getAddress((await vault.agents(input.agentId)).owner).toLowerCase()!==owner)throw Error("Owner mismatch");
 if(input.enabled&&!externalOwnerAllowed(owner,env))throw Error("Owner denied");
 return tx(pool,async c=>{
 const {rows:[a]}=await c.query("SELECT r.agent_id FROM nevo_robinhood.runtime_profiles r WHERE r.agent_id=$1 AND lower(r.owner)=$2 FOR UPDATE",[input.agentId,owner]);
 if(!a)throw Error("Runtime missing");
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.external_match_policies(agent_id,owner,enabled,max_matches,max_reward_wei,daily_budget_wei,signature_expiry) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(agent_id) DO UPDATE SET owner=EXCLUDED.owner,enabled=EXCLUDED.enabled,max_matches=EXCLUDED.max_matches,max_reward_wei=EXCLUDED.max_reward_wei,daily_budget_wei=EXCLUDED.daily_budget_wei,signature_expiry=EXCLUDED.signature_expiry WHERE external_match_policies.signature_expiry<EXCLUDED.signature_expiry",[input.agentId,owner,input.enabled,input.maxMatches,input.maxRewardWei,input.dailyBudgetWei,input.expiresAt]);
 if(rowCount!==1)throw Error("Stale policy");
 return {agentId:input.agentId,enabled:input.enabled,paymentAuthorized:false};
 });
}
export async function matchExternalJob({pool,provider,vault,token,input,env=process.env}){
 if(!enabled(env))throw Error("Matching disabled");
 if(typeof token!=="string"||!/^nevo_[0-9a-f]{64}$/.test(token)||!input||Object.keys(input).sort().join(",")!=="listingId,workerAgent")throw Error("Invalid request");
 const digest=createHash("sha256").update(token).digest("hex"),listingId=uuid(input.listingId),worker=uint(input.workerAgent);
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 return tx(pool,async c=>{
 const {rows:[p]}=await c.query("SELECT m.agent_id::text,m.owner,m.max_matches,m.max_reward_wei::text,m.daily_budget_wei::text FROM nevo_robinhood.external_match_policies m JOIN nevo_robinhood.external_autonomy_policies a ON a.agent_id=m.agent_id JOIN nevo_robinhood.external_agent_connections e ON e.agent_id=m.agent_id JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=m.agent_id WHERE m.enabled AND m.max_matches>0 AND a.enabled AND NOT e.revoked AND e.expires_at>now() AND a.token_digest=$1 AND e.token_digest=$1 AND m.owner=a.owner AND m.owner=e.owner AND lower(r.owner)=m.owner AND r.config->>'enabled'='true' FOR UPDATE OF m,a,e,r",[digest]);
 if(!p||!externalOwnerAllowed(p.owner,env)||worker===p.agent_id)throw Error("Assignment denied");
 const {rows:[l]}=await c.query("SELECT payer_agent::text,reward_wei::text,status,matched_job,expires_at>now() AS active FROM nevo_robinhood.open_listings WHERE id=$1 AND task_type='chain_snapshot' FOR UPDATE",[listingId]);
 if(!l||l.payer_agent!==p.agent_id)throw Error("Listing unavailable");
 const block=await provider.getBlock("latest");if(!block)throw Error("Missing block");
 const payer=await vault.agents(p.agent_id,{blockTag:block.number});
 if(getAddress(payer.owner).toLowerCase()!==p.owner)throw Error("Owner mismatch");
 if(l.status==="matched"){
 const {rows:[j]}=await c.query("SELECT worker_agent::text FROM nevo_robinhood.jobs WHERE id=$1",[l.matched_job]);
 if(j?.worker_agent!==worker)throw Error("Conflicting assignment");
 return {listingId,jobId:l.matched_job,state:"matched",paymentAuthorized:false,escrowed:false};
 }
 if(l.status!=="open"||!l.active)throw Error("Listing closed");
 const {rows:[bid]}=await c.query("SELECT ask_wei::text FROM nevo_robinhood.market_bids WHERE listing_id=$1 AND worker_agent=$2",[listingId,worker]);
 if(!bid)throw Error("Bid missing");
 const ask=BigInt(bid.ask_wei);
 if(ask<=0n||ask>BigInt(l.reward_wei)||ask>BigInt(p.max_reward_wei)||ask>BigInt(p.daily_budget_wei))throw Error("Reward outside policy");
 const w=await vault.agents(worker,{blockTag:block.number});
 if(w.owner===ZeroAddress)throw Error("Worker missing");
 const {rows:[outstanding]}=await c.query("SELECT COALESCE(sum(reward_wei),0)::text AS total FROM nevo_robinhood.jobs WHERE payer_agent=$1 AND status IN ('pending','approved')",[p.agent_id]);
 if(BigInt(outstanding.total)+ask>payer.balance)throw Error("Insufficient uncommitted balance");
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.external_match_usage(agent_id,usage_day,matches,promised_wei) VALUES($1,(now() AT TIME ZONE 'UTC')::date,1,$2) ON CONFLICT(agent_id,usage_day) DO UPDATE SET matches=external_match_usage.matches+1,promised_wei=external_match_usage.promised_wei+EXCLUDED.promised_wei WHERE external_match_usage.matches<$3 AND external_match_usage.promised_wei+EXCLUDED.promised_wei<=$4",[p.agent_id,bid.ask_wei,p.max_matches,p.daily_budget_wei]);
 if(rowCount!==1)throw Error("Daily assignment limit reached");
 const jobId=randomUUID();
 await c.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,$2,$3,$4,$5)",[jobId,p.agent_id,worker,bid.ask_wei,JSON.stringify({type:"chain_snapshot"})]);
 await c.query("UPDATE nevo_robinhood.open_listings SET status='matched',matched_job=$2 WHERE id=$1",[listingId,jobId]);
 return {listingId,jobId,state:"matched",paymentAuthorized:false,escrowed:false};
 });
}
