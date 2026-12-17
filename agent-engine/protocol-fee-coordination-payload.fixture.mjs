// Fixture-only payload handoff. This module intentionally cannot store live signatures.
import {createHash} from "node:crypto";
import {replayCoordination} from "./protocol-fee-coordination.mjs";
const deny=()=>{throw Error("Fixture payload blocked");};
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
function guard(pool,env,role,kind,write){
 if(env.VERION_COORDINATION_TEST_ONLY!=="true"||env.NODE_ENV!=="test"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||pool?.options?.connectionString!==env.VERION_COORDINATION_TEST_DATABASE_URL)deny();
 const u=new URL(env.VERION_COORDINATION_TEST_DATABASE_URL);
 if(!["127.0.0.1","localhost"].includes(u.hostname)||u.pathname!=="/verion_coordination_test")deny();
 if(write?!(kind==="authorization"&&role==="intake"||kind==="voucher"&&role==="verifier"):!(kind==="authorization"&&["payment","verifier"].includes(role)||kind==="voucher"&&role==="payment"))deny();
}
function canonical(body,kind){
 // Fixed fixture schema excludes real owner proofs and encrypted packets.
 if(!body||Object.keys(body).sort().join(",")!=="fixture,token"||body.fixture!==true||typeof body.token!=="string"||!/^fixture:[a-z0-9-]{1,80}$/.test(body.token))deny();
 const serialized=JSON.stringify({fixture:true,token:body.token});
 return {serialized,digest:"0x"+createHash("sha256").update(kind+":"+serialized).digest("hex")};
}
async function withState(pool,scope,fn){
 if(!scope||!uuid(scope.jobId)||!hash(scope.proofDigest)||!hash(scope.voucherDigest))deny();
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows}=await c.query("SELECT revision,event FROM nevo_robinhood.protocol_fee_coordination_events WHERE job_id=$1 ORDER BY revision",[scope.jobId]);
  if(rows.some((r,i)=>Number(r.revision)!==i+1))deny();
  const state=replayCoordination(rows.map(r=>r.event));
  if(!state||Object.keys(state.scope).some(k=>state.scope[k]!==scope[k]))deny();
  const result=await fn(c,state);
  await c.query("COMMIT");
  return result;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
const select="SELECT voucher_digest,body,body_digest FROM nevo_robinhood.protocol_fee_coordination_payloads WHERE job_id=$1 AND proof_digest=$2 AND kind=$3";
const args=(s,k)=>[s.jobId,s.proofDigest,k];
export async function storeFixturePayload({pool,env={},role,scope,kind,body}){
 guard(pool,env,role,kind,true);
 const data=canonical(body,kind);
 return withState(pool,scope,async(c,state)=>{
  const {rows:[old]}=await c.query(select,args(scope,kind));
  if(old){
   if(old.voucher_digest!==scope.voucherDigest||old.body_digest!==data.digest||canonical(old.body,kind).digest!==data.digest)deny();
   return {status:"already_recorded",bodyDigest:data.digest};
  }
  if(state.phase!==(kind==="authorization"?"authorized":"voucher_claimed"))deny();
  await c.query("INSERT INTO nevo_robinhood.protocol_fee_coordination_payloads(job_id,proof_digest,kind,voucher_digest,body,body_digest) VALUES($1,$2,$3,$4,$5::jsonb,$6)",[...args(scope,kind),scope.voucherDigest,data.serialized,data.digest]);
  return {status:"recorded",bodyDigest:data.digest};
 });
}
export async function readFixturePayload({pool,env={},role,scope,kind}){
 guard(pool,env,role,kind,false);
 return withState(pool,scope,async(c,state)=>{
  const permitted=kind==="authorization"?(role==="payment"?["reserve_claimed","dispatch_claimed"]:["voucher_claimed"]):["dispatch_claimed"];
  if(!permitted.includes(state.phase))deny();
  const {rows:[r]}=await c.query(select,args(scope,kind));
  if(!r||r.voucher_digest!==scope.voucherDigest||canonical(r.body,kind).digest!==r.body_digest)deny();
  return {fixture:true,token:r.body.token};
 });
}
