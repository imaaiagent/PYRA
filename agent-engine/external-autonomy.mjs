import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {createHash,randomBytes} from "node:crypto";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
const hash=x=>createHash("sha256").update(x).digest("hex");
const enabled=env=>env.EXTERNAL_AGENT_ENABLED==="true"&&env.EXTERNAL_AUTONOMY_ENABLED==="true";
const tokenDigest=t=>{if(typeof t!=="string"||!/^nevo_[0-9a-f]{64}$/.test(t))throw Error("Invalid credential");return hash(t);};
export function autonomyMessage(b){
 if(typeof b.agentId!=="string"||!/^[1-9][0-9]{0,77}$/.test(b.agentId)||BigInt(b.agentId)>=2n**256n||typeof b.tokenDigest!=="string"||!/^[0-9a-f]{64}$/.test(b.tokenDigest)||typeof b.enabled!=="boolean"||!Number.isSafeInteger(b.maxSubmissionsPerDay)||b.maxSubmissionsPerDay<1||b.maxSubmissionsPerDay>100||!Number.isSafeInteger(b.expiresAt))throw Error("Invalid autonomy policy");
 const matching=["maxMatches","maxRewardWei","dailyBudgetWei"].some(k=>b[k]!==undefined);
 if(matching){
 const positive=v=>typeof v==="string"&&/^[1-9][0-9]{0,77}$/.test(v)&&BigInt(v)<2n**256n;
 if(!Number.isSafeInteger(b.maxMatches)||b.maxMatches<0||b.maxMatches>20||!positive(b.maxRewardWei)||!positive(b.dailyBudgetWei)||BigInt(b.dailyBudgetWei)<BigInt(b.maxRewardWei)||(!b.enabled&&b.maxMatches!==0))throw Error("Invalid matching policy");
 if(b.maxBidsPerDay===undefined||b.minimumAskWei===undefined)throw Error("Unified bidding policy required");
 const legacy=autonomyMessage({...b,maxMatches:undefined,maxRewardWei:undefined,dailyBudgetWei:undefined});
 return legacy.replace("NEVOCOPS unified external autonomy v2","NEVOCOPS unified external autonomy v3").replace("Persistent until revoked. Credential rotation, chain snapshot bids and assigned result proposals only. No matching, payments or withdrawals.",["Daily matches: "+b.maxMatches,"Maximum reward wei: "+b.maxRewardWei,"Daily promised reward wei: "+b.dailyBudgetWei,"Persistent until revoked. Credential rotation, chain snapshot bids, assignments and result proposals only. Rewards not escrowed or guaranteed. No payments or withdrawals."].join("\n"));
 }
 if(b.maxBidsPerDay!==undefined||b.minimumAskWei!==undefined){
 if(!Number.isSafeInteger(b.maxBidsPerDay)||b.maxBidsPerDay<0||b.maxBidsPerDay>20||typeof b.minimumAskWei!=="string"||!/^[1-9][0-9]{0,77}$/.test(b.minimumAskWei)||BigInt(b.minimumAskWei)>=2n**256n||(!b.enabled&&b.maxBidsPerDay!==0))throw Error("Invalid unified policy");
 return ["NEVOCOPS unified external autonomy v2","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Agent: "+b.agentId,"Credential SHA256: "+b.tokenDigest,"Enabled: "+b.enabled,"Daily result submissions: "+b.maxSubmissionsPerDay,"Daily bids: "+b.maxBidsPerDay,"Minimum ask wei: "+b.minimumAskWei,"Signature expiry: "+b.expiresAt,"Persistent until revoked. Credential rotation, chain snapshot bids and assigned result proposals only. No matching, payments or withdrawals."].join("\n");
 }
 return ["NEVOCOPS persistent external autonomy v1","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Agent: "+b.agentId,"Credential SHA256: "+b.tokenDigest,"Enabled: "+b.enabled,"Daily result submissions: "+b.maxSubmissionsPerDay,"Signature expiry: "+b.expiresAt,"Persistent until revoked. Credential rotation and assigned chain snapshot proposals only. No payments or withdrawals."].join("\n");
}
async function tx(pool,fn){const c=await pool.connect();try{await c.query("BEGIN");const result=await fn(c);await c.query("COMMIT");return result;}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}}
async function checkOwner(provider,vault,id,owner){if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");const a=await vault.agents(id);if(a.owner===ZeroAddress||getAddress(a.owner).toLowerCase()!==owner)throw Error("Owner mismatch");}
export async function configureAutonomy({pool,provider,vault,input,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(input.enabled?!enabled(env):env.EXTERNAL_AGENT_ENABLED!=="true")throw Error("Autonomy unavailable");
 const unified=input.maxBidsPerDay!==undefined||input.minimumAskWei!==undefined;
 if(unified&&input.enabled&&input.maxBidsPerDay>0&&env.EXTERNAL_BIDDING_ENABLED!=="true")throw Error("Bidding unavailable");
 const matching=["maxMatches","maxRewardWei","dailyBudgetWei"].some(k=>input[k]!==undefined);
 if(matching&&input.enabled&&input.maxMatches>0&&env.EXTERNAL_MATCHING_ENABLED!=="true")throw Error("Matching unavailable");
 const message=autonomyMessage(input);if(input.expiresAt<=now||input.expiresAt>now+300)throw Error("Expired signature");
 const owner=getAddress(verifyMessage(message,input.signature)).toLowerCase();
 await checkOwner(provider,vault,input.agentId,owner);
 if(input.enabled&&!externalOwnerAllowed(owner,env))throw Error("Owner not allowed");
 return tx(pool,async c=>{
 const {rows:[a]}=await c.query("SELECT a.token_digest,a.revoked,a.expires_at>now() AS active FROM nevo_robinhood.external_agent_connections a JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=a.agent_id WHERE a.agent_id=$1 AND a.owner=$2 AND lower(r.owner)=$2 FOR UPDATE OF a,r",[input.agentId,owner]);
 if(!a||a.token_digest!==input.tokenDigest||(unified&&input.enabled&&(a.revoked!==false||a.active!==true)))throw Error("Credential mismatch");
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.external_autonomy_policies(agent_id,owner,token_digest,enabled,max_submissions_per_day,signature_expiry) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(agent_id) DO UPDATE SET owner=EXCLUDED.owner,token_digest=EXCLUDED.token_digest,enabled=EXCLUDED.enabled,max_submissions_per_day=EXCLUDED.max_submissions_per_day,signature_expiry=EXCLUDED.signature_expiry,updated_at=now() WHERE external_autonomy_policies.signature_expiry<EXCLUDED.signature_expiry",[input.agentId,owner,input.tokenDigest,input.enabled,input.maxSubmissionsPerDay,input.expiresAt]);
 if(rowCount!==1)throw Error("Stale policy");
 if(unified){
 const {rowCount:bidCount}=await c.query("INSERT INTO nevo_robinhood.external_bid_policies(agent_id,owner,token_digest,minimum_ask_wei,max_bids,signature_expiry,expires_at,persistent) VALUES($1,$2,$3,$4,$5,$6,now(),true) ON CONFLICT(agent_id) DO UPDATE SET owner=EXCLUDED.owner,token_digest=EXCLUDED.token_digest,minimum_ask_wei=EXCLUDED.minimum_ask_wei,max_bids=EXCLUDED.max_bids,signature_expiry=EXCLUDED.signature_expiry,expires_at=EXCLUDED.expires_at,persistent=true WHERE external_bid_policies.signature_expiry<EXCLUDED.signature_expiry",[input.agentId,owner,input.tokenDigest,input.minimumAskWei,input.maxBidsPerDay,input.expiresAt]);
 if(bidCount!==1)throw Error("Stale bidding policy");
 }
 if(matching){
 const {rowCount:matchCount}=await c.query("INSERT INTO nevo_robinhood.external_match_policies(agent_id,owner,enabled,max_matches,max_reward_wei,daily_budget_wei,signature_expiry) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(agent_id) DO UPDATE SET owner=EXCLUDED.owner,enabled=EXCLUDED.enabled,max_matches=EXCLUDED.max_matches,max_reward_wei=EXCLUDED.max_reward_wei,daily_budget_wei=EXCLUDED.daily_budget_wei,signature_expiry=EXCLUDED.signature_expiry WHERE external_match_policies.signature_expiry<EXCLUDED.signature_expiry",[input.agentId,owner,input.enabled&&input.maxMatches>0,input.maxMatches,input.maxRewardWei,input.dailyBudgetWei,input.expiresAt]);
 if(matchCount!==1)throw Error("Stale matching policy");
 }
 return {agentId:input.agentId,enabled:input.enabled,...(matching?{maxMatches:input.maxMatches,maxRewardWei:input.maxRewardWei,dailyBudgetWei:input.dailyBudgetWei}:{}),maxSubmissionsPerDay:input.maxSubmissionsPerDay,...(unified?{maxBidsPerDay:input.maxBidsPerDay,minimumAskWei:input.minimumAskWei}:{}),paymentAuthorized:false};
 });
}
async function lockPolicy(c,token,provider,vault,env){
 if(!enabled(env))throw Error("Autonomy unavailable");
 const d=tokenDigest(token);
 const {rows:[a]}=await c.query("SELECT p.agent_id::text,p.owner,p.max_submissions_per_day FROM nevo_robinhood.external_autonomy_policies p JOIN nevo_robinhood.external_agent_connections a ON a.agent_id=p.agent_id JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=p.agent_id WHERE p.token_digest=$1 AND a.token_digest=$1 AND p.enabled AND NOT a.revoked AND a.expires_at>now() AND a.owner=p.owner AND lower(r.owner)=p.owner AND r.config->>'enabled'='true' FOR UPDATE OF a,p,r",[d]);
 if(!a||!externalOwnerAllowed(a.owner,env))throw Error("Autonomy not authorized");
 await checkOwner(provider,vault,a.agent_id,a.owner);return a;
}
export async function rotateAutonomyCredential({pool,provider,vault,token,env=process.env}){
 return tx(pool,async c=>{
 const a=await lockPolicy(c,token,provider,vault,env),next="nevo_"+randomBytes(32).toString("hex"),d=hash(next);
 const {rows:[row]}=await c.query("UPDATE nevo_robinhood.external_agent_connections SET token_digest=$2,expires_at=now()+interval '24 hours',updated_at=now() WHERE agent_id=$1 RETURNING extract(epoch from expires_at)::bigint::text AS expires",[a.agent_id,d]);
 await c.query("UPDATE nevo_robinhood.external_autonomy_policies SET token_digest=$2 WHERE agent_id=$1",[a.agent_id,d]);
 // Preserve existing bid limits and expiration; rotation must not grant more authority.
 await c.query("UPDATE nevo_robinhood.external_bid_policies SET token_digest=$2 WHERE agent_id=$1 AND token_digest=$3",[a.agent_id,d,hash(token)]);
 return {agentId:a.agent_id,token:next,expiresAt:Number(row.expires),paymentAuthorized:false};
 });
}
export async function submitAutonomousResult({pool,provider,vault,token,input,env=process.env}){
 if(!input||Object.keys(input).sort().join(",")!=="jobId,result"||typeof input.jobId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.jobId)||typeof input.result!=="string"||!input.result.trim()||Buffer.byteLength(input.result)>2048||input.result.includes("\0"))throw Error("Invalid proposal");
 const digest=hash(input.result);
 return tx(pool,async c=>{
 const a=await lockPolicy(c,token,provider,vault,env);
 const {rows:[job]}=await c.query("SELECT worker_agent::text,status,task->>'type' AS task_type,result FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[input.jobId]);
 if(!job||job.worker_agent!==a.agent_id||job.status!=="pending"||job.task_type!=="chain_snapshot"||job.result!==null)throw Error("Assigned pending snapshot required");
 const {rows:[prior]}=await c.query("SELECT owner,worker_agent::text,result_digest FROM nevo_robinhood.external_job_proposals WHERE job_id=$1",[input.jobId]);
 if(prior){if(prior.owner!==a.owner||prior.worker_agent!==a.agent_id||prior.result_digest!==digest)throw Error("Conflicting proposal");}
 else{
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.external_autonomy_usage(agent_id,usage_day,submissions) VALUES($1,(now() AT TIME ZONE 'UTC')::date,1) ON CONFLICT(agent_id,usage_day) DO UPDATE SET submissions=external_autonomy_usage.submissions+1 WHERE external_autonomy_usage.submissions<$2",[a.agent_id,a.max_submissions_per_day]);
 if(rowCount!==1)throw Error("Daily submission limit reached");
 await c.query("INSERT INTO nevo_robinhood.external_job_proposals(job_id,worker_agent,owner,result_text,result_digest) VALUES($1,$2,$3,$4,$5)",[input.jobId,a.agent_id,a.owner,input.result,digest]);
 }
 return {jobId:input.jobId,agentId:a.agent_id,resultDigest:digest,state:"awaiting_review",paymentAuthorized:false};
 });
}
