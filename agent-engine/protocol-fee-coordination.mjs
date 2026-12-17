import {isDeepStrictEqual} from "node:util";
// Review candidate only. No signing, provider, wallet or worker startup imports.
// A durable claim is intentionally NOT authority to send a transaction.
const digest=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false};
const deny=()=>{throw Error("Invalid coordination transition");};
const keys=(o,k)=>o&&Object.keys(o).sort().join(",")===k;
const scopeKeys="deadline,epoch,jobId,proofDigest,voucherDigest";
const terminal=new Set(["expired_before_dispatch","reconciliation_required","confirmed"]);
const types=new Set(["authorized","reserve_claimed","reserved","voucher_claimed","voucher_ready","dispatch_claimed","submitted","confirmed","expired","uncertain","fixture_reauthorized"]);
function validateScope(s){
 if(!keys(s,scopeKeys)||!uuid(s.jobId)||!digest(s.proofDigest)||!digest(s.voucherDigest)||!positive(s.deadline)||typeof s.epoch!=="string"||! /^(0|[1-9][0-9]*)$/.test(s.epoch))deny();
}
function sameScope(a,b){return Object.keys(a).every(k=>a[k]===b[k]);}
function validateEvent(e){
 if(!keys(e,e?.type==="fixture_reauthorized"?"at,eventId,recovery,scope,txHash,type":"at,eventId,scope,txHash,type")||!digest(e.eventId)||!positive(e.at)||!types.has(e.type))deny();
 validateScope(e.scope);
 if(["submitted","confirmed"].includes(e.type)?!digest(e.txHash):e.txHash!==null)deny();
}
export function reduceCoordination(state,event){
 validateEvent(event);
 const {type,scope,at,txHash}=event;
 if(!state){
  if(type!=="authorized"||scope.deadline-at>300||scope.deadline-at<=190)deny();
  return {...closed,scope:{...scope},phase:"authorized",at,revision:1,generation:1,usedDigests:[scope.proofDigest,scope.voucherDigest],txHash:null};
 }
 // Synthetic recovery review only. Never accepts a real owner signature or
 // grants permission to retire a production reservation. The new event is
 // appended in the same job stream; prior generation history stays intact.
 if(type==="fixture_reauthorized"){
  const r=event.recovery,old=state.scope;
  if(state.phase!=="expired_before_dispatch"||state.txHash!==null||at<state.at||scope.jobId!==old.jobId||BigInt(scope.epoch)<BigInt(old.epoch)||scope.deadline-at>300||scope.deadline-at<=190||scope.proofDigest===scope.voucherDigest||state.usedDigests.some(d=>d===scope.proofDigest||d===scope.voucherDigest))deny();
  if(!keys(r,"attempts,canonical,confirmations,confirmedTimestamp,fixture,hashes,nonceLatest,noncePending,observedAt,outcomes,ownerReview,previousProofDigest,previousVoucherDigest,settled")||r.fixture!==true||r.ownerReview!==true||r.canonical!==true||r.settled!==false||r.attempts!==0||r.hashes!==0||r.outcomes!==0||r.nonceLatest!==0||r.noncePending!==0||r.previousProofDigest!==old.proofDigest||r.previousVoucherDigest!==old.voucherDigest||!Number.isSafeInteger(r.confirmations)||r.confirmations<12||!positive(r.confirmedTimestamp)||r.confirmedTimestamp<old.deadline||!positive(r.observedAt)||r.observedAt<r.confirmedTimestamp||r.observedAt>at||at-r.observedAt>15)deny();
  return {...closed,scope:{...scope},phase:"authorized",at,revision:state.revision+1,generation:state.generation+1,usedDigests:[...state.usedDigests,scope.proofDigest,scope.voucherDigest],txHash:null};
 }
 if(!sameScope(state.scope,scope)||at<state.at||terminal.has(state.phase))deny();
 const remaining=scope.deadline-at;
 let phase=type,nextHash=state.txHash;
 if(type==="expired"){
  if(remaining>0)deny();
  phase=["reserve_claimed","voucher_claimed","dispatch_claimed","submitted"].includes(state.phase)?"reconciliation_required":"expired_before_dispatch";
 }else if(type==="uncertain"){
  if(!["reserve_claimed","voucher_claimed","dispatch_claimed","submitted"].includes(state.phase))deny();
  phase="reconciliation_required";
 }else if(type==="reserve_claimed"){
  if(state.phase!=="authorized"||remaining<130)deny();
 }else if(type==="reserved"){
  if(state.phase!=="reserve_claimed"||remaining<120)deny();
 }else if(type==="voucher_claimed"){
  if(state.phase!=="reserved"||remaining<=60)deny();
 }else if(type==="voucher_ready"){
  if(state.phase!=="voucher_claimed"||remaining<=60)deny();
 }else if(type==="dispatch_claimed"){
  if(state.phase!=="voucher_ready"||remaining<=35)deny();
 }else if(type==="submitted"){
  if(state.phase!=="dispatch_claimed")deny();
  nextHash=txHash;
 }else if(type==="confirmed"){
  if(state.phase!=="submitted"||state.txHash!==txHash)deny();
 }else deny();
 return {...closed,scope:{...scope},phase,at,revision:state.revision+1,generation:state.generation,usedDigests:[...state.usedDigests],txHash:nextHash};
}
export function replayCoordination(events){
 if(!Array.isArray(events))deny();
 let state=null;const seen=new Set();
 for(const e of events){if(seen.has(e?.eventId))deny();state=reduceCoordination(state,e);seen.add(e.eventId);}
 return state;
}
// The only proposed persistence path: serialize writers with the existing
// settlement advisory lock; compare revision; append one immutable event.
// Caller must supply verified evidence from a future trusted adapter. The
// candidate is intentionally unavailable unless an isolated test environment
// explicitly enables it; it must not be wired into current production workers.
export async function appendCoordinationEvent({pool,event,expectedRevision,env={}}){
 if(env.VERION_COORDINATION_TEST_ONLY!=="true"||env.NODE_ENV!=="test"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||typeof env.VERION_COORDINATION_TEST_DATABASE_URL!=="string"||pool?.options?.connectionString!==env.VERION_COORDINATION_TEST_DATABASE_URL)deny();
 const url=new URL(env.VERION_COORDINATION_TEST_DATABASE_URL);
 if(!["localhost","127.0.0.1","::1","[::1]"].includes(url.hostname)||url.pathname!=="/verion_coordination_test")deny();
 validateEvent(event);
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)deny();
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows}=await c.query("SELECT revision,event FROM nevo_robinhood.protocol_fee_coordination_events WHERE job_id=$1 ORDER BY revision",[event.scope.jobId]);
  if(rows.some((r,i)=>Number(r.revision)!==i+1))deny();
  const events=rows.map(r=>r.event);
  const state=replayCoordination(events);
  const old=events.find(e=>e.eventId===event.eventId);
  if(old){
   if(!isDeepStrictEqual(old,event))deny();
   await c.query("COMMIT");
   return {...closed,status:"already_recorded",state};
  }
  if((state?.revision??0)!==expectedRevision)deny();
  const next=reduceCoordination(state,event);
  await c.query("INSERT INTO nevo_robinhood.protocol_fee_coordination_events(job_id,revision,event_id,event) VALUES($1,$2,$3,$4::jsonb)",[event.scope.jobId,next.revision,event.eventId,JSON.stringify(event)]);
  await c.query("COMMIT");
  return {...closed,status:"recorded",state:next};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
