import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {randomBytes,createHash} from "node:crypto";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
const vaultAddress=robinhoodVaultAddress();
const providers=["muse","claude","openclaw","custom"];
const digest=token=>createHash("sha256").update(token).digest("hex");
 // Explicit deployment mode; pilot owners must be listed, never inferred.
export function externalOwnerAllowed(owner,env=process.env){
 if(env.EXTERNAL_AGENT_ACCESS_MODE==="public")return true;
 if(env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot")return false;
 const entries=(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").map(s=>s.trim().toLowerCase());
 return entries.length<=50&&entries.every(s=>/^0x[0-9a-f]{40}$/.test(s))&&entries.includes(owner.toLowerCase());
}

export function externalConnectionMessage(input){
 if(typeof input.agentId!=="string"||!/^[1-9][0-9]{0,77}$/.test(input.agentId)||BigInt(input.agentId)>=2n**256n||!providers.includes(input.provider)||!["connect","revoke"].includes(input.action)||!Number.isSafeInteger(input.expiresAt))throw Error("Invalid connection authorization");
 return ["NEVOCOPS external agent connection v1","Chain: 4663","Vault: "+vaultAddress,"Agent: "+input.agentId,"Provider: "+input.provider,"Action: "+input.action,"Scope: read-only agent context","Signature expiry: "+input.expiresAt].join("\n");
}
export async function configureExternalConnection({pool,provider,vault,input,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(env.EXTERNAL_AGENT_ENABLED!=="true")throw Error("External connections disabled");
 const message=externalConnectionMessage(input);
 if(input.expiresAt<=now||input.expiresAt>now+300)throw Error("Expired authorization");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const signer=getAddress(verifyMessage(message,input.signature));
 const agent=await vault.agents(input.agentId);
 if(agent.owner===ZeroAddress||getAddress(agent.owner)!==signer)throw Error("Owner signature required");
 if(input.action==="connect"&&!externalOwnerAllowed(signer,env))throw Error("External connections not available for this owner");
 const owner=signer.toLowerCase(),token="nevo_"+randomBytes(32).toString("hex");
 const client=await pool.connect();
 try{
 await client.query("BEGIN");
 const {rows:[profile]}=await client.query("SELECT owner FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 FOR UPDATE",[input.agentId]);
 if(!profile||getAddress(profile.owner)!==signer)throw Error("Runtime owner mismatch");
 const {rowCount}=await client.query("INSERT INTO nevo_robinhood.external_agent_connections(agent_id,owner,provider,token_digest,signature_expiry,expires_at,revoked) VALUES($1,$2,$3,$4,$5,to_timestamp($6),$7) ON CONFLICT(agent_id) DO UPDATE SET owner=EXCLUDED.owner,provider=EXCLUDED.provider,token_digest=EXCLUDED.token_digest,signature_expiry=EXCLUDED.signature_expiry,expires_at=EXCLUDED.expires_at,revoked=EXCLUDED.revoked,updated_at=now() WHERE external_agent_connections.signature_expiry<EXCLUDED.signature_expiry",[input.agentId,owner,input.provider,digest(token),input.expiresAt,now+86400,input.action==="revoke"]);
 if(rowCount!==1)throw Error("Stale connection authorization");
 await client.query("COMMIT");
 return {agentId:input.agentId,provider:input.provider,connected:input.action==="connect",token:input.action==="connect"?token:null,expiresAt:now+86400,scope:"read_only",paymentAuthorized:false};
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
export async function authenticateExternalAgent({pool,provider,vault,token,env=process.env}){
 if(env.EXTERNAL_AGENT_ENABLED!=="true"||typeof token!=="string"||!/^nevo_[0-9a-f]{64}$/.test(token))throw Error("External authorization required");
 const {rows:[row]}=await pool.query("SELECT c.agent_id::text,c.owner,c.provider FROM nevo_robinhood.external_agent_connections c JOIN nevo_robinhood.runtime_profiles p ON p.agent_id=c.agent_id WHERE c.token_digest=$1 AND c.revoked=false AND c.expires_at>now() AND lower(p.owner)=c.owner",[digest(token)]);
 if(!row||(await provider.getNetwork()).chainId!==4663n)throw Error("External authorization required");
 if(!externalOwnerAllowed(row.owner,env))throw Error("External authorization required");
 const agent=await vault.agents(row.agent_id);
 if(getAddress(agent.owner).toLowerCase()!==row.owner)throw Error("External authorization required");
 return {agentId:row.agent_id,provider:row.provider,scope:"read_only",paymentAuthorized:false};
}
