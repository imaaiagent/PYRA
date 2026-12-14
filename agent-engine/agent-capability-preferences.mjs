import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {getCapability,capabilityDirectory} from "./capability-registry.mjs";
const idOk=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const VAULT=robinhoodVaultAddress();
export function normalizeEnrollment(input){
 if(!input||!idOk(input.agentId)||!Number.isSafeInteger(input.revision)||input.revision<0||input.revision>=2147483647||!Number.isSafeInteger(input.expiresAt)||!Array.isArray(input.capabilities)||input.capabilities.length>14||input.capabilities.some(x=>typeof x!=="string"||!getCapability(x))||new Set(input.capabilities).size!==input.capabilities.length)throw Error("Invalid capability enrollment");
 return {agentId:input.agentId,revision:input.revision,expiresAt:input.expiresAt,capabilities:[...input.capabilities].sort()};
}
export function enrollmentMessage(input){
 const b=normalizeEnrollment(input);
 return ["VERION agent capability preferences v1","Chain: 4663","Vault: "+VAULT.toLowerCase(),"Agent: "+b.agentId,"Revision: "+b.revision,"Capabilities: "+(b.capabilities.join(",")||"none"),"Signature expiry: "+b.expiresAt,"Preferences only. No execution or payment authorization."].join("\n");
}
async function checkOwner(provider,vault,agentId,owner){
 if(!idOk(agentId)||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid agent or chain");
 const agent=await vault.agents(agentId);
 if(agent.owner===ZeroAddress||getAddress(agent.owner)!==getAddress(owner))throw Error("Current owner required");
}
export async function readEnrollment(pool,provider,vault,owner,agentId,env=process.env){
 owner=getAddress(owner).toLowerCase();
 await checkOwner(provider,vault,agentId,owner);
 const {rows:[row]}=await pool.query("SELECT owner,revision,capabilities,updated_at FROM nevo_robinhood.agent_capability_preferences WHERE agent_id=$1",[agentId]);
 await checkOwner(provider,vault,agentId,owner);
 const current=row?.owner===owner;
 return {agentId,owner,revision:row?.revision??0,capabilities:current?row.capabilities:[],updatedAt:current?row.updated_at:null,directory:capabilityDirectory(env),mode:"preferences_only",executionAuthorized:false,paymentAuthorized:false};
}
export async function configureEnrollment(pool,provider,vault,sessionOwner,input,now=Math.floor(Date.now()/1000)){
 const b=normalizeEnrollment(input);
 if(b.expiresAt<=now||b.expiresAt>now+300)throw Error("Expired enrollment");
 const owner=getAddress(verifyMessage(enrollmentMessage(b),input.signature)).toLowerCase();
 if(owner!==getAddress(sessionOwner).toLowerCase())throw Error("Session owner signature required");
 await checkOwner(provider,vault,b.agentId,owner);
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  const {rows:[row]}=await c.query("SELECT revision FROM nevo_robinhood.agent_capability_preferences WHERE agent_id=$1 FOR UPDATE",[b.agentId]);
  if((row?.revision??0)!==b.revision)throw Error("Stale enrollment");
  await checkOwner(provider,vault,b.agentId,owner);
  const {rowCount}=row?await c.query("UPDATE nevo_robinhood.agent_capability_preferences SET owner=$2,capabilities=$3::jsonb,revision=revision+1,updated_at=now() WHERE agent_id=$1 AND revision=$4",[b.agentId,owner,JSON.stringify(b.capabilities),b.revision]):await c.query("INSERT INTO nevo_robinhood.agent_capability_preferences(agent_id,owner,capabilities,revision) VALUES($1,$2,$3::jsonb,1) ON CONFLICT DO NOTHING",[b.agentId,owner,JSON.stringify(b.capabilities)]);
  if(rowCount!==1)throw Error("Stale enrollment");
  await c.query("COMMIT");
  return {agentId:b.agentId,owner,revision:b.revision+1,capabilities:b.capabilities,mode:"preferences_only",executionAuthorized:false,paymentAuthorized:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
