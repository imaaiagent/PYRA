import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import pg from "pg";
import {reduceCoordination,replayCoordination,appendCoordinationEvent} from "./protocol-fee-coordination.mjs";
const hash=x=>"0x"+createHash("sha256").update(x).digest("hex");
const scope=()=>({jobId:randomUUID(),epoch:"5",deadline:1300,proofDigest:hash("proof"),voucherDigest:hash("voucher")});
const event=(s,type,at,txHash=null)=>({scope:s,type,at,txHash,eventId:hash(s.jobId+":"+type+":"+at)});
const path=s=>[event(s,"authorized",1000),event(s,"reserve_claimed",1010),event(s,"reserved",1050),event(s,"voucher_claimed",1060),event(s,"voucher_ready",1100),event(s,"dispatch_claimed",1150)];
test("ordered stages preserve exact scope and never grant execution authority",()=>{
 const s=scope(),tx=hash("tx");
 const state=replayCoordination([...path(s),event(s,"submitted",1310,tx),event(s,"confirmed",1400,tx)]);
 assert.equal(state.phase,"confirmed");assert.equal(state.revision,8);assert.equal(state.txHash,tx);
 assert.equal(state.paymentAuthorized,false);assert.equal(state.broadcast,false);assert.equal(state.retryAllowed,false);
});
test("rejects stale timing, duplicate claims, changed scope, and out-of-order stages",()=>{
 const s=scope(),a=reduceCoordination(null,event(s,"authorized",1000)),rc=reduceCoordination(a,event(s,"reserve_claimed",1010)),r=reduceCoordination(rc,event(s,"reserved",1050)),vc=reduceCoordination(r,event(s,"voucher_claimed",1060)),v=reduceCoordination(vc,event(s,"voucher_ready",1100)),d=reduceCoordination(v,event(s,"dispatch_claimed",1150));
 for(const [state,e] of [[null,event(s,"authorized",1110)],[null,event(s,"authorized",999)],[a,event(s,"reserved",1050)],[rc,event(s,"reserved",1181)],[a,event(s,"voucher_ready",1100)],[vc,event(s,"voucher_ready",1240)],[v,event(s,"dispatch_claimed",1265)],[d,event(s,"dispatch_claimed",1160)],[v,event({...s,epoch:"6"},"dispatch_claimed",1150)],[d,event(s,"submitted",1149,hash("tx"))]])assert.throws(()=>reduceCoordination(state,e));
 assert.throws(()=>replayCoordination([event(s,"authorized",1000),event(s,"authorized",1000)]));
});
test("expiry before claim is terminal, expiry or crash after claim requires reconciliation",()=>{
 const s=scope(),events=path(s);
 for(let i=1;i<=6;i++){
  const state=replayCoordination([...events.slice(0,i),event(s,"expired",1300)]);
  assert.equal(state.phase,[2,4,6].includes(i)?"reconciliation_required":"expired_before_dispatch");
  assert.throws(()=>reduceCoordination(state,event(s,"authorized",1301)));
 }
 const d=replayCoordination(events),u=reduceCoordination(d,event(s,"uncertain",1160));
 assert.equal(u.phase,"reconciliation_required");assert.throws(()=>reduceCoordination(u,event(s,"dispatch_claimed",1161)));
 const submitted=reduceCoordination(d,event(s,"submitted",1160,hash("tx")));
 assert.equal(reduceCoordination(submitted,event(s,"expired",1300)).phase,"reconciliation_required");
 assert.throws(()=>reduceCoordination(submitted,event(s,"confirmed",1400,hash("other"))));
});
test("production-like environments cannot reach persistence",async()=>{
 let calls=0;const url="postgresql://fixture@localhost/verion_coordination_test";
 const pool={options:{connectionString:url},connect(){calls++;throw Error("unexpected");}};
 const env={VERION_COORDINATION_TEST_ONLY:"true",NODE_ENV:"test",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",VERION_COORDINATION_TEST_DATABASE_URL:url};
 const e=event(scope(),"authorized",1000);
 for(const patch of [{NODE_ENV:"production"},{VERION_COORDINATION_TEST_ONLY:"false"},{SETTLEMENT_PAUSED:"false"},{PAYMENT_EXECUTION_ENABLED:"true"},{VERION_COORDINATION_TEST_DATABASE_URL:"postgresql://fixture@production.internal/verion_coordination_test"}])await assert.rejects(()=>appendCoordinationEvent({pool,event:e,expectedRevision:0,env:{...env,...patch}}));
 assert.equal(calls,0);
});
test("disposable PostgreSQL: CAS, idempotence, competing claims, immutable history",{skip:!process.env.VERION_COORDINATION_TEST_DATABASE_URL},async()=>{
 const url=process.env.VERION_COORDINATION_TEST_DATABASE_URL;
 const env={VERION_COORDINATION_TEST_ONLY:"true",NODE_ENV:"test",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",VERION_COORDINATION_TEST_DATABASE_URL:url};
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  const u=new URL(url);assert.ok(["localhost","127.0.0.1"].includes(u.hostname));assert.equal(u.pathname,"/verion_coordination_test");
  await pool.query(readFileSync(new URL("./protocol-fee-coordination.test-schema.sql",import.meta.url),"utf8"));
  const s=scope(),events=path(s);
  const append=(e,expectedRevision)=>appendCoordinationEvent({pool,event:e,expectedRevision,env});
  for(let i=0;i<5;i++)assert.equal((await append(events[i],i)).status,"recorded");
  assert.equal((await append(events[4],4)).status,"already_recorded");
  await assert.rejects(()=>append({...events[4],at:1101},4));
  const claims=await Promise.allSettled([append(events[5],5),append(event(s,"dispatch_claimed",1151),5)]);
  assert.equal(claims.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(claims.filter(x=>x.status==="rejected").length,1);
  assert.equal((await append(event(s,"uncertain",1160),6)).state.phase,"reconciliation_required");
  await assert.rejects(()=>append(event(s,"dispatch_claimed",1161),7));
  const {rows}=await pool.query("SELECT revision FROM nevo_robinhood.protocol_fee_coordination_events WHERE job_id=$1 ORDER BY revision",[s.jobId]);
  assert.deepEqual(rows.map(x=>x.revision),[1,2,3,4,5,6,7]);
  await assert.rejects(()=>pool.query("DELETE FROM nevo_robinhood.protocol_fee_coordination_events WHERE job_id=$1",[s.jobId]));
  await assert.rejects(()=>pool.query("UPDATE nevo_robinhood.protocol_fee_coordination_events SET event=event WHERE job_id=$1",[s.jobId]));
 }finally{await pool.end();}
});
