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
// Read-only comparison with the same filters used by external/context.
export async function describeHostedOpportunitySource(client,agentId){
 const {rows:[r]}=await client.query("SELECT count(*)::int AS open_count,count(*) FILTER (WHERE l.payer_agent=$1)::int AS own_listings,count(*) FILTER (WHERE l.payer_agent<>$1 AND b.already_bid)::int AS already_bid,count(*) FILTER (WHERE l.payer_agent<>$1 AND NOT b.already_bid)::int AS visible_count FROM nevo_engine.open_listings l CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM nevo_engine.market_bids b WHERE b.listing_id=l.id AND b.worker_agent=$1) AS already_bid) b WHERE l.status='open' AND l.expires_at>now()",[agentId]);
 if(!r||["open_count","own_listings","already_bid","visible_count"].some(k=>!Number.isSafeInteger(r[k])||r[k]<0)||r.open_count!==r.own_listings+r.already_bid+r.visible_count)throw Error("Invalid diagnostic");
 return {agentId,...r};
}
// Selection is advisory; the existing authenticated match endpoint rechecks all signed limits.
export async function matchHostedOpportunity({client,state,call}){
 const {rows:[candidate]}=await client.query("SELECT l.id AS listing_id,b.worker_agent::text FROM nevo_engine.open_listings l JOIN nevo_engine.market_bids b ON b.listing_id=l.id JOIN nevo_engine.external_match_policies m ON m.agent_id=l.payer_agent WHERE l.payer_agent=$1 AND l.status='open' AND l.task_type='chain_snapshot' AND l.expires_at>now() AND m.enabled AND m.max_matches>0 AND b.worker_agent<>l.payer_agent AND b.ask_wei>0 AND b.ask_wei<=l.reward_wei AND b.ask_wei<=m.max_reward_wei AND b.ask_wei<=m.daily_budget_wei ORDER BY l.created_at,b.ask_wei,b.worker_agent,l.id LIMIT 1",[state.agentId]);
 if(!candidate)return false;
 const receipt=await call(state.token,"match_job",{listingId:candidate.listing_id,workerAgent:candidate.worker_agent});
 if(receipt.listingId!==candidate.listing_id||receipt.state!=="matched"||typeof receipt.jobId!=="string"||receipt.paymentAuthorized!==false||receipt.escrowed!==false)throw Error("Invalid matching receipt");
 return true;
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
 let received=null;
 try{bid=(await bidOpportunity({state:result.state,call:transport.call,minimumRewardWei:env.EXTERNAL_RUNNER_MINIMUM_REWARD_WEI,onDiagnostic:counts=>{received=counts.received;console.log("Hosted bid eligibility:",JSON.stringify(counts));}})).bid;bidStatus=bid?"confirmed":"no_eligible_listing";}catch{bidStatus="not_confirmed";}
 if(received===0){try{console.log("Hosted bid source:",JSON.stringify(await describeHostedOpportunitySource(c,id)));}catch{console.log("Hosted bid source: unavailable");}}
 console.log("Hosted bidding status:",bidStatus);
 }
 if(env.EXTERNAL_RUNNER_MATCHING_ENABLED==="true"){
 let matchingStatus="not_confirmed";
 try{matchingStatus=await matchHostedOpportunity({client:c,state:result.state,call:transport.call})?"confirmed":"no_eligible_listing";}catch{/* Never bypass the signed payer policy. */}
 console.log("Hosted matching status:",matchingStatus);
 }
 return {submitted:result.submitted,bid};
 }catch(e){broken=true;throw e;}
 finally{
 if(locked){try{const {rows:[u]}=await c.query("SELECT pg_advisory_unlock(hashtextextended($1,0)) AS released",[lockKey]);if(u?.released!==true)broken=true;}catch{broken=true;}}
 c.release(broken);
 }
}
