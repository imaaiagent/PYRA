import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
import {validateState} from "./external-runner-store.mjs";
import {runExternalTick,makeExternalTransport} from "./external-runner.mjs";
import {bidOpportunity} from "./external-opportunities.mjs";
function keyOf(key){if(typeof key!=="string"||!/^[0-9a-f]{64}$/.test(key))throw Error("Invalid runner encryption key");return Buffer.from(key,"hex");}
export function sealHostedState(state,key,id){
 validateState(state);if(state.agentId!==id)throw Error("Agent mismatch");
 const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",keyOf(key),iv);
 cipher.setAAD(Buffer.from("nevocops-hosted-v1:"+id));
 const body=Buffer.concat([cipher.update(JSON.stringify(state),"utf8"),cipher.final()]);
 return Buffer.concat([iv,cipher.getAuthTag(),body]).toString("base64");
}
export function unsealHostedState(value,key,id){
 if(typeof value!=="string"||value.length>45000000)throw Error("Invalid checkpoint");
 const buf=Buffer.from(value,"base64");if(buf.length<29)throw Error("Invalid checkpoint");
 const d=createDecipheriv("aes-256-gcm",keyOf(key),buf.subarray(0,12));
 d.setAAD(Buffer.from("nevocops-hosted-v1:"+id));d.setAuthTag(buf.subarray(12,28));
 const state=validateState(JSON.parse(Buffer.concat([d.update(buf.subarray(28)),d.final()]).toString("utf8")));
 if(state.agentId!==id)throw Error("Agent mismatch");return state;
}
export async function runHostedTick({pool,provider,env=process.env,transportFactory=makeExternalTransport}){
 if(env.HOSTED_RUNNER_ENABLED!=="true")return {disabled:true};
 const id=env.EXTERNAL_RUNNER_AGENT_ID,key=env.HOSTED_RUNNER_STATE_KEY;
 if(typeof id!=="string"||!/^[1-9][0-9]{0,77}$/.test(id)||BigInt(id)>=2n**256n)throw Error("Invalid hosted agent");
 keyOf(key);
 const transport=transportFactory(env.EXTERNAL_RUNNER_ORIGIN);
 const c=await pool.connect();
 let locked=false,broken=false;
 const lockKey="nevocops-hosted-runner:"+id;
 try{
 const {rows:[l]}=await c.query("SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired",[lockKey]);
 locked=l?.acquired===true;if(!locked)return {busy:true};
 const {rows:[r]}=await c.query("SELECT sealed_state FROM nevo_engine.hosted_runner_state WHERE agent_id=$1",[id]);
 const save=async state=>{const sealed=sealHostedState(state,key,id);await c.query("INSERT INTO nevo_engine.hosted_runner_state(agent_id,sealed_state) VALUES($1,$2) ON CONFLICT(agent_id) DO UPDATE SET sealed_state=EXCLUDED.sealed_state,updated_at=now()",[id,sealed]);};
 let state;
 if(r)state=unsealHostedState(r.sealed_state,key,id);
 else{
 state=validateState({agentId:id,token:env.EXTERNAL_RUNNER_TOKEN,expiresAt:Number(env.EXTERNAL_RUNNER_EXPIRES_AT),pending:{}});
 if(state.expiresAt*1000<=Date.now())throw Error("Bootstrap credential expired");
 await save(state);
 }
 const result=await runExternalTick({state,save,provider,...transport});
 let bid=false,bidStatus="disabled";
 if(env.EXTERNAL_RUNNER_BIDDING_ENABLED==="true"){
 try{bid=(await bidOpportunity({state:result.state,call:transport.call,minimumRewardWei:env.EXTERNAL_RUNNER_MINIMUM_REWARD_WEI})).bid;bidStatus=bid?"confirmed":"no_eligible_listing";}catch{bidStatus="not_confirmed";}console.log("Hosted bidding status:",bidStatus);
 }
 return {submitted:result.submitted,bid};
 }catch(e){broken=true;throw e;}
 finally{
 if(locked){try{const {rows:[u]}=await c.query("SELECT pg_advisory_unlock(hashtextextended($1,0)) AS released",[lockKey]);if(u?.released!==true)broken=true;}catch{broken=true;}}
 c.release(broken);
 }
}
