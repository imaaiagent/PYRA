import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {getAddress,verifyMessage} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
const id=v=>typeof v==="string"&&/^[1-9][0-9]{0,77}$/.test(v)&&BigInt(v)<2n**256n;
const wei=v=>id(v);
export function quotaMessage(b){
 if(!b||!Array.isArray(b.updates)||b.updates.length<1||b.updates.length>2||!Number.isSafeInteger(b.expiresAt))throw Error("Invalid quota request");
 const seen=new Set();
 const lines=b.updates.flatMap(u=>{
 if(!u||Object.keys(u).sort().join(",")!=="agentId,dailyBudgetWei,maxMatches,maxSubmissionsPerDay"||!id(u.agentId)||seen.has(u.agentId)||!Number.isSafeInteger(u.maxSubmissionsPerDay)||u.maxSubmissionsPerDay<1||u.maxSubmissionsPerDay>100||!Number.isSafeInteger(u.maxMatches)||u.maxMatches<0||u.maxMatches>20||!wei(u.dailyBudgetWei))throw Error("Invalid quota values");
 seen.add(u.agentId);
 return ["Agent: "+u.agentId,"Daily submissions: "+u.maxSubmissionsPerDay,"Daily matches: "+u.maxMatches,"Daily promised reward wei: "+u.dailyBudgetWei];
 });
 return ["NEVOCOPS existing delegation quota update v1","Chain: 4663","Vault: "+robinhoodVaultAddress()+"",...lines,"Signature expiry: "+b.expiresAt,"Update existing active delegation only. No new credential, no reset of usage, no payment or withdrawal authority."].join("\n");
}
export async function updateExistingQuotas({pool,provider,vault,input,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||env.EXTERNAL_AGENT_ENABLED!=="true"||env.EXTERNAL_AUTONOMY_ENABLED!=="true")throw Error("Pilot delegation unavailable");
 const message=quotaMessage(input);
 if(input.expiresAt<=now||input.expiresAt>now+300||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid authorization");
 const owner=getAddress(verifyMessage(message,input.signature)).toLowerCase();
 if(!externalOwnerAllowed(owner,env))throw Error("Owner not allowed");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 const ordered=[...input.updates].sort((a,b)=>BigInt(a.agentId)<BigInt(b.agentId)?-1:1);
 for(const u of ordered){
 const {rows:[p]}=await c.query("SELECT a.signature_expiry AS autonomy_expiry,m.signature_expiry AS match_expiry,m.enabled AS match_enabled,m.max_reward_wei::text FROM nevo_robinhood.external_autonomy_policies a JOIN nevo_robinhood.external_match_policies m ON m.agent_id=a.agent_id JOIN nevo_robinhood.external_agent_connections e ON e.agent_id=a.agent_id JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=a.agent_id WHERE a.agent_id=$1 AND a.owner=$2 AND m.owner=$2 AND e.owner=$2 AND lower(r.owner)=$2 AND a.enabled AND NOT e.revoked AND e.expires_at>now() AND e.token_digest=a.token_digest AND r.config->>'enabled'='true' FOR UPDATE OF a,m,e,r",[u.agentId,owner]);
 if(!p||getAddress((await vault.agents(u.agentId)).owner).toLowerCase()!==owner||BigInt(p.autonomy_expiry)>=BigInt(input.expiresAt)||BigInt(p.match_expiry)>=BigInt(input.expiresAt)||(!p.match_enabled&&u.maxMatches!==0)||BigInt(u.dailyBudgetWei)<BigInt(p.max_reward_wei))throw Error("Existing active delegation required");
 await c.query("UPDATE nevo_robinhood.external_autonomy_policies SET max_submissions_per_day=$2,signature_expiry=$3,updated_at=now() WHERE agent_id=$1",[u.agentId,u.maxSubmissionsPerDay,input.expiresAt]);
 await c.query("UPDATE nevo_robinhood.external_match_policies SET max_matches=$2,daily_budget_wei=$3,signature_expiry=$4 WHERE agent_id=$1",[u.agentId,u.maxMatches,u.dailyBudgetWei,input.expiresAt]);
 }
 await c.query("COMMIT");return {updated:input.updates.map(x=>x.agentId),paymentAuthorized:false,credentialRotated:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
