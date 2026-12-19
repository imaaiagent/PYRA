// Isolated coordinator integration fixture. No production worker or RPC imports.
// Each role gets one durable claim before invoking its fixture adapter.
import {createHash} from "node:crypto";
import {appendCoordinationEvent,replayCoordination} from "./protocol-fee-coordination.mjs";
const deny=()=>{throw Error("Fixture coordination blocked");};
const digest=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false};
const hash=x=>"0x"+createHash("sha256").update(x).digest("hex");
const stages={
 authorized:{role:"payment",claim:"reserve_claimed",result:"reserved",adapter:"reserve",runway:130,resultRunway:120},
 reserved:{role:"verifier",claim:"voucher_claimed",result:"voucher_ready",adapter:"issue",runway:61,resultRunway:61},
 voucher_ready:{role:"payment",claim:"dispatch_claimed",result:"submitted",adapter:"dispatch",runway:36,resultRunway:0}
};
function fixtureOnly(pool,env){
 if(env.VERION_COORDINATION_TEST_ONLY!=="true"||env.NODE_ENV!=="test"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||pool?.options?.connectionString!==env.VERION_COORDINATION_TEST_DATABASE_URL)deny();
 const u=new URL(env.VERION_COORDINATION_TEST_DATABASE_URL);
 if(!["127.0.0.1","localhost"].includes(u.hostname)||u.pathname!=="/verion_coordination_test")deny();
}
function makeEvent(scope,type,at,txHash=null){
 return {scope,type,at,txHash,eventId:hash([scope.jobId,scope.proofDigest,type,at,txHash??""].join(":"))};
}
export async function readFixtureCoordination({pool,jobId,env={}}){
 fixtureOnly(pool,env);
 const {rows}=await pool.query("SELECT revision,event FROM nevo_robinhood.protocol_fee_coordination_events WHERE job_id=$1 ORDER BY revision",[jobId]);
 if(rows.some((r,i)=>Number(r.revision)!==i+1))deny();
 return replayCoordination(rows.map(r=>r.event));
}
export async function tickFixtureCoordination({pool,jobId,role,env={},clock,adapters={}}){
 fixtureOnly(pool,env);
 if(!["payment","verifier"].includes(role)||typeof clock!=="function")deny();
 const current=await readFixtureCoordination({pool,jobId,env});
 if(!current)return {...closed,status:"not_found"};
 const stage=Object.hasOwn(stages,current.phase)?stages[current.phase]:null;
 const now=clock();
 if(!Number.isSafeInteger(now)||now<current.at)deny();
 // Claimed stages must never automatically resume after a worker restart.
 if(!stage||stage.role!==role)return {...closed,status:"no_action",phase:current.phase};
 if(current.scope.deadline-now<stage.runway)return {...closed,status:"insufficient_runway",phase:current.phase};
 if(typeof adapters[stage.adapter]!=="function")deny();
 const append=(event,expectedRevision)=>appendCoordinationEvent({pool,event,expectedRevision,env});
 let claim;
 try{claim=await append(makeEvent(current.scope,stage.claim,now),current.revision);}
 catch{return {...closed,status:"claim_rejected"};}
 if(claim.status!=="recorded")return {...closed,status:"claim_already_recorded"};
 try{
  // Only fixture results are accepted; real signatures, ciphertext and RPC
  // payloads are never handled by this test coordinator.
  const effectTime=clock();
  if(!Number.isSafeInteger(effectTime)||effectTime<now||current.scope.deadline-effectTime<stage.runway)deny();
  const result=await adapters[stage.adapter]({scope:{...current.scope}});
  if(!result||result.fixture!==true||result.ok!==true||Object.keys(result).sort().join(",")!==(stage.adapter==="dispatch"?"fixture,ok,txHash":"fixture,ok"))deny();
  if(stage.adapter==="dispatch"&&!digest(result.txHash))deny();
  const finished=clock();
  if(!Number.isSafeInteger(finished)||finished<now||current.scope.deadline-finished<stage.resultRunway&&stage.adapter!=="dispatch")deny();
  const saved=await append(makeEvent(current.scope,stage.result,finished,result.txHash??null),claim.state.revision);
  return {...closed,status:"fixture_stage_completed",phase:saved.state.phase};
 }catch{
  // Do not repeat an adapter whose result or persistence might be ambiguous.
  // Best-effort recording only; if DB is unavailable the durable claim remains.
  try{const t=clock();await append(makeEvent(current.scope,"uncertain",Math.max(now,t)),claim.state.revision);}catch{}
  return {...closed,status:"reconciliation_required"};
 }
}
