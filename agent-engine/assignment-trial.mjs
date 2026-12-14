import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {normalizeCapabilityTask,executeRegisteredTask,verifyRegisteredTask} from "./capability-registry.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
export const ASSIGNMENT_TYPES=Object.freeze(["chain_snapshot","token_supply_report","contract_security_report","wallet_balance_report","abi_codec_development","token_holder_sample_report","v4_token_launch_report","v4_pool_report","v4_swap_volume_report","market_intelligence_report","v4_pool_forecast_report","v4_trading_analysis_report"]);
const VAULT=robinhoodVaultAddress();
const idOk=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const nowSeconds=()=>Math.floor(Date.now()/1000);
export function assignmentEnabled(owner,env=process.env){
 return env.ASSIGNMENT_PILOT_ENABLED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&externalOwnerAllowed(owner,env);
}
export function normalizeAssignment(input){
 if(!input||!uuid(input.id)||!idOk(input.agentId)||!idOk(input.workerId)||input.agentId===input.workerId||!Number.isSafeInteger(input.expiresAt)||!ASSIGNMENT_TYPES.includes(input.task?.type))throw Error("Invalid research request");
 return {id:input.id,agentId:input.agentId,workerId:input.workerId,expiresAt:input.expiresAt,task:normalizeCapabilityTask(input.task)};
}
export function assignmentMessage(input){
 const b=normalizeAssignment(input);
 return ["VERION unpaid agent assignment v1","Chain: 4663","Vault: "+VAULT.toLowerCase(),"Request: "+b.id,"Requester: "+b.agentId,"Worker: "+b.workerId,"Task: "+b.task.type,...(b.task.type==="chain_snapshot"?[]:["Task parameters: "+JSON.stringify(b.task)]),"Execution deadline: "+b.expiresAt,"Internal trial only. No reward, payment, trading or inference charge."].join("\n");
}
async function ownerCheck(p,vault,id,owner){
 if(!idOk(id)||(await p.getNetwork()).chainId!==4663n)throw Error("Invalid agent or chain");
 const a=await vault.agents(id);
 if(a.owner===ZeroAddress||getAddress(a.owner).toLowerCase()!==owner)throw Error("Current owner required");
}
async function preferenceCheck(db,id,owner,type){
 const {rows:[r]}=await db.query("SELECT owner,capabilities FROM nevo_robinhood.agent_capability_preferences WHERE agent_id=$1",[id]);
 if(r?.owner!==owner||!Array.isArray(r.capabilities)||!r.capabilities.includes(type))throw Error("Select capability first");
}
async function tx(pool,fn){
 const c=await pool.connect();try{await c.query("BEGIN");const r=await fn(c);await c.query("COMMIT");return r;}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function listAssignments(pool,p,vault,owner,agentId,env=process.env){
 owner=getAddress(owner).toLowerCase();await ownerCheck(p,vault,agentId,owner);
 const {rows}=await pool.query("SELECT id,agent_id::text,worker_id::text,task,state,result,evidence,created_at,finished_at,expires_at FROM nevo_robinhood.assignment_trials WHERE (agent_id=$1 OR worker_id=$1) AND owner=$2 ORDER BY created_at DESC,id LIMIT 50",[agentId,owner]);
 await ownerCheck(p,vault,agentId,owner);
 return {agentId,owner,enabled:assignmentEnabled(owner,env),supportedTypes:ASSIGNMENT_TYPES,requests:rows,paymentAuthorized:false};
}
export async function enqueueAssignment(pool,p,vault,sessionOwner,input,env=process.env,now=nowSeconds()){
 const b=normalizeAssignment(input),owner=getAddress(sessionOwner).toLowerCase();
 if(!assignmentEnabled(owner,env))throw Error("Assignment pilot unavailable");
 if(b.expiresAt<=now||b.expiresAt>now+300)throw Error("Expired research authorization");
 if(getAddress(verifyMessage(assignmentMessage(b),input.signature)).toLowerCase()!==owner)throw Error("Session owner signature required");
 await ownerCheck(p,vault,b.agentId,owner);
 await ownerCheck(p,vault,b.workerId,owner);
 if(!["chain_snapshot","abi_codec_development"].includes(b.task.type)){const head=await p.getBlockNumber(),anchor=b.task.blockNumber??b.task.toBlock??b.task.pool?.blockNumber;if(!Number.isSafeInteger(head)||!Number.isSafeInteger(anchor)||head-anchor+1<12||head-anchor>5000)throw Error("Recent confirmed block required");}
 if((b.task.type==="token_holder_sample_report"&&b.task.addresses.length>8)||(b.task.type==="market_intelligence_report"&&b.task.holderAddresses.length>8))throw Error("Sample limit exceeded");
 return tx(pool,async c=>{
  await c.query("SELECT pg_advisory_xact_lock(4663, 8133)");
  await preferenceCheck(c,b.workerId,owner,b.task.type);
  await ownerCheck(p,vault,b.workerId,owner);
  await ownerCheck(p,vault,b.agentId,owner);
  const {rows:[quota]}=await c.query("SELECT count(*)::int AS total,count(*) FILTER(WHERE owner=$1)::int AS own FROM nevo_robinhood.assignment_trials WHERE created_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",[owner]);
  if(!Number.isInteger(quota?.total)||!Number.isInteger(quota?.own)||quota.total>=100||quota.own>=3)throw Error("Assignment quota exhausted");
  const {rowCount}=await c.query("INSERT INTO nevo_robinhood.assignment_trials(id,agent_id,worker_id,owner,task,expires_at) VALUES($1,$2,$3,$4,$5::jsonb,to_timestamp($6)) ON CONFLICT DO NOTHING",[b.id,b.agentId,b.workerId,owner,JSON.stringify(b.task),b.expiresAt]);
  if(rowCount!==1)throw Error("Assignment request already used");
  return {id:b.id,agentId:b.agentId,state:"queued",paymentAuthorized:false};
 });
}
// Claim exactly once. Crashed or expired requests fail, never automatically
// retry. This table is separate from paid jobs and all settlement workers.
export async function runAssignmentOnce({pool,provider,vault,env=process.env,clock=nowSeconds,execute=executeRegisteredTask,verify=verifyRegisteredTask}){
 if(env.ASSIGNMENT_PILOT_ENABLED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot")return false;
 const request=await tx(pool,async c=>{
  await c.query("UPDATE nevo_robinhood.assignment_trials SET state='failed',finished_at=now() WHERE state IN ('queued','running') AND expires_at<=now()");
  const {rows:[r]}=await c.query("SELECT id,agent_id::text,worker_id::text,owner,task,extract(epoch from expires_at)::bigint::text AS deadline FROM nevo_robinhood.assignment_trials WHERE state='queued' AND expires_at>now() ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED");
  if(!r)return null;
  const updated=await c.query("UPDATE nevo_robinhood.assignment_trials SET state='running' WHERE id=$1 AND state='queued'",[r.id]);
  if(updated.rowCount!==1)throw Error("Assignment claim lost");
  return r;
 });
 if(!request)return false;
 const check=async()=>{
  if(!assignmentEnabled(request.owner,env)||clock()>=Number(request.deadline)||!ASSIGNMENT_TYPES.includes(request.task?.type))throw Error("Assignment authorization unavailable");
  await ownerCheck(provider,vault,request.agent_id,request.owner);
  await ownerCheck(provider,vault,request.worker_id,request.owner);
  await preferenceCheck(pool,request.worker_id,request.owner,request.task.type);
 };
 try{
  await check();
  const output=await execute(normalizeCapabilityTask(request.task),provider);
  if(output?.paymentAuthorized!==false)throw Error("Invalid research result");
  const evidence=await verify(request.task,output,provider);
  if(evidence?.state!=="evidence_verified"||evidence.resultDigest!==output.digest||evidence.taskType!==request.task.type||evidence.paymentAuthorized!==false)throw Error("Assignment verification failed");
  await check();
  const r=await pool.query("UPDATE nevo_robinhood.assignment_trials SET state='verified',result=$2::jsonb,evidence=$3::jsonb,finished_at=now() WHERE id=$1 AND state='running' AND expires_at>now()",[request.id,JSON.stringify(output),JSON.stringify(evidence)]);
  if(r.rowCount===1)return true;
 }catch{/* Do not expose RPC errors or retry a consumed request. */}
 await pool.query("UPDATE nevo_robinhood.assignment_trials SET state='failed',finished_at=now() WHERE id=$1 AND state='running'",[request.id]);
 return true;
}
