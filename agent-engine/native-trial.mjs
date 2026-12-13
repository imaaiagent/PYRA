import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {randomUUID} from "node:crypto";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
export function nativeTrialMessage(input){
 if(typeof input.agentId!=="string"||!/^[1-9][0-9]{0,77}$/.test(input.agentId)||BigInt(input.agentId)>=2n**256n||!Number.isSafeInteger(input.expiresAt))throw Error("Invalid trial authorization");
 return ["NEVOCOPS one-time native investigation v1","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Agent: "+input.agentId,"Signature expiry: "+input.expiresAt,"No payment authorization"].join("\n");
}
// Lifetime platform request ceiling, deliberately not a rolling or monetary budget.
// Reservations are never automatically refunded after an uncertain provider call.
export async function reserveNativeTrial({pool,provider,vault,input,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(env.NATIVE_TRIAL_ENABLED!=="true")throw Error("Native trial disabled");
 const cap=Number(env.NATIVE_TRIAL_LIFETIME_CAP);
 if(!/^[1-9][0-9]{0,5}$/.test(env.NATIVE_TRIAL_LIFETIME_CAP||"")||!Number.isSafeInteger(cap))throw Error("Trial cap unavailable");
 const message=nativeTrialMessage(input);
 if(input.expiresAt<=now||input.expiresAt>now+300)throw Error("Expired authorization");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const owner=getAddress(verifyMessage(message,input.signature));
 const agent=await vault.agents(input.agentId);
 if(agent.owner===ZeroAddress||getAddress(agent.owner)!==owner)throw Error("Owner signature required");
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(4663, 8127)");
  const {rows:[profile]}=await client.query("SELECT owner FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 FOR UPDATE",[input.agentId]);
  if(!profile||getAddress(profile.owner)!==owner)throw Error("Runtime owner mismatch");
  const {rows:[used]}=await client.query("SELECT count(*)::text AS total FROM nevo_robinhood.native_trial_claims");
  if(BigInt(used.total)>=BigInt(cap))throw Error("Platform trial quota exhausted");
  const requestId=randomUUID();
  const {rowCount}=await client.query("INSERT INTO nevo_robinhood.native_trial_claims(owner,agent_id,request_id) VALUES($1,$2,$3) ON CONFLICT(owner) DO NOTHING",[owner.toLowerCase(),input.agentId,requestId]);
  if(rowCount!==1)throw Error("Native trial already used");
  await client.query("COMMIT");
  return {requestId,agentId:input.agentId,state:"reserved",paymentAuthorized:false};
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
