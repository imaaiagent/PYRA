import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {randomUUID} from "node:crypto";
import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const enabled=e=>e.MARKET_PILOT_ENABLED==="true"&&e.NATIVE_MARKET_AUTOMATION_ENABLED==="true"&&e.EXTERNAL_AGENT_ACCESS_MODE==="pilot";
export function policyMessage(b){
 if(!uint(b.agentId)||!["bid","match"].includes(b.role)||typeof b.enabled!=="boolean"||!uint(b.limitWei)||!Number.isInteger(b.maxActions)||b.maxActions<1||b.maxActions>5||!Number.isSafeInteger(b.expiresAt)||!Number.isSafeInteger(b.validUntil))throw Error("Invalid policy");
 return ["VERION native market policy v1","Chain: 4663","Vault: "+robinhoodVaultAddress().toLowerCase(),"Agent: "+b.agentId,"Role: "+b.role,"Enabled: "+b.enabled,"Limit wei: "+b.limitWei,"Maximum actions per UTC day: "+b.maxActions,"Valid until: "+b.validUntil,"Signature expiry: "+b.expiresAt,"Chain snapshots only. Proposed rewards only. No escrow, payment, withdrawal or trading authority."].join("\n");
}
async function tx(pool,fn){const c=await pool.connect();try{await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8134)");const r=await fn(c);await c.query("COMMIT");return r;}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}}
export async function configureNativeMarket({pool,provider,vault,input,sessionOwner,env=process.env,now=Math.floor(Date.now()/1000)}){
 const message=policyMessage(input),owner=getAddress(sessionOwner).toLowerCase();
 if(input.enabled&&!enabled(env)||input.expiresAt<=now||input.expiresAt>now+300||input.validUntil<=now||input.validUntil>now+86400||getAddress(verifyMessage(message,input.signature)).toLowerCase()!==owner||!externalOwnerAllowed(owner,env)||(await provider.getNetwork()).chainId!==4663n)throw Error("Policy denied");
 if(getAddress((await vault.agents(input.agentId)).owner).toLowerCase()!==owner)throw Error("Owner mismatch");
 return tx(pool,async c=>{const r=await c.query("INSERT INTO nevo_robinhood.native_market_policies(agent_id,role,owner,enabled,limit_wei,max_actions,valid_until,signature_expiry) VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7),$8) ON CONFLICT(agent_id,role) DO UPDATE SET owner=EXCLUDED.owner,enabled=EXCLUDED.enabled,limit_wei=EXCLUDED.limit_wei,max_actions=EXCLUDED.max_actions,valid_until=EXCLUDED.valid_until,signature_expiry=EXCLUDED.signature_expiry WHERE native_market_policies.signature_expiry<EXCLUDED.signature_expiry",[input.agentId,input.role,owner,input.enabled,input.limitWei,input.maxActions,input.validUntil,input.expiresAt]);if(r.rowCount!==1)throw Error("Stale policy");return {agentId:input.agentId,role:input.role,enabled:input.enabled,paymentAuthorized:false};});
}
export async function runNativeMarketOnce({pool,provider,vault,env=process.env}){
 if(!enabled(env))return false;
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 return tx(pool,async c=>{
 const {rows:policies}=await c.query("SELECT agent_id::text,role,owner,limit_wei::text,max_actions FROM nevo_robinhood.native_market_policies WHERE enabled AND valid_until>now() ORDER BY agent_id,role LIMIT 20 FOR UPDATE");
 for(const p of policies){
 if(!externalOwnerAllowed(p.owner,env))continue;
 const agent=await vault.agents(p.agent_id);if(getAddress(agent.owner).toLowerCase()!==p.owner)continue;
 const {rows:[usage]}=await c.query("SELECT count(*)::int AS n FROM nevo_robinhood.native_market_actions WHERE agent_id=$1 AND role=$2 AND created_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",[p.agent_id,p.role]);if(usage.n>=p.max_actions)continue;
 const {rows:[l]}=await c.query(p.role==="bid"?"SELECT l.id,l.payer_agent::text,l.reward_wei::text FROM nevo_robinhood.open_listings l WHERE l.status='open' AND l.task_type='chain_snapshot' AND l.expires_at>now() AND l.payer_agent<>$1 AND l.reward_wei>=$2 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.market_bids b WHERE b.listing_id=l.id AND b.worker_agent=$1) ORDER BY l.created_at,l.id LIMIT 1 FOR UPDATE OF l SKIP LOCKED":"SELECT l.id,l.payer_agent::text,l.reward_wei::text,b.worker_agent::text,b.ask_wei::text FROM nevo_robinhood.open_listings l JOIN nevo_robinhood.market_bids b ON b.listing_id=l.id WHERE l.status='open' AND l.task_type='chain_snapshot' AND l.expires_at>now() AND l.payer_agent=$1 AND b.ask_wei<=$2 AND b.ask_wei<=l.reward_wei ORDER BY l.created_at,b.ask_wei,b.worker_agent LIMIT 1 FOR UPDATE OF l SKIP LOCKED",[p.agent_id,p.limit_wei]);if(!l)continue;
 const workerId=p.role==="bid"?p.agent_id:l.worker_agent,payer=await vault.agents(l.payer_agent),worker=await vault.agents(workerId);
 if((p.role==="bid"?worker.owner:payer.owner).toLowerCase()!==p.owner||payer.owner===ZeroAddress||worker.owner===ZeroAddress||!externalOwnerAllowed(payer.owner.toLowerCase(),env)||!externalOwnerAllowed(worker.owner.toLowerCase(),env)||workerId===l.payer_agent)continue;
 const {rows:[pref]}=await c.query("SELECT owner,capabilities FROM nevo_robinhood.agent_capability_preferences WHERE agent_id=$1",[workerId]);if(pref?.owner!==worker.owner.toLowerCase()||!pref.capabilities?.includes("chain_snapshot"))continue;
 if(BigInt(l.reward_wei)>payer.balance)continue;
 if(p.role==="bid"){await c.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,$2,$3)",[l.id,workerId,p.limit_wei]);}
 else{const {rows:[o]}=await c.query("SELECT COALESCE(sum(reward_wei),0)::text AS total FROM nevo_robinhood.jobs WHERE payer_agent=$1 AND status IN ('pending','approved')",[p.agent_id]);if(BigInt(o.total)+BigInt(l.ask_wei)>payer.balance)continue;const id=randomUUID();await c.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,$2,$3,$4,$5)",[id,p.agent_id,workerId,l.ask_wei,JSON.stringify({type:"chain_snapshot"})]);await c.query("UPDATE nevo_robinhood.open_listings SET status='matched',matched_job=$2 WHERE id=$1",[l.id,id]);}
 await c.query("INSERT INTO nevo_robinhood.native_market_actions(agent_id,role,listing_id) VALUES($1,$2,$3)",[p.agent_id,p.role,l.id]);return true;
 }return false;
 });
}

export async function readNativeMarket({pool,provider,vault,agentId,sessionOwner,env=process.env}){
 const owner=getAddress(sessionOwner).toLowerCase();
 if(!uint(agentId)||(await provider.getNetwork()).chainId!==4663n||getAddress((await vault.agents(agentId)).owner).toLowerCase()!==owner)throw Error("Owner required");
 const {rows:policies}=await pool.query("SELECT role,enabled,limit_wei::text,max_actions,valid_until,valid_until>now() AS active FROM nevo_robinhood.native_market_policies WHERE agent_id=$1 AND owner=$2 ORDER BY role",[agentId,owner]);
 const {rows:actions}=await pool.query("SELECT a.role,a.listing_id,a.created_at FROM nevo_robinhood.native_market_actions a JOIN nevo_robinhood.native_market_policies p ON p.agent_id=a.agent_id AND p.role=a.role WHERE a.agent_id=$1 AND p.owner=$2 ORDER BY a.created_at DESC LIMIT 20",[agentId,owner]);
 return {agentId,owner,available:enabled(env)&&externalOwnerAllowed(owner,env),policies,actions,paymentAuthorized:false};
}
