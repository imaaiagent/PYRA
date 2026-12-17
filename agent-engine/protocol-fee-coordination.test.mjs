import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import pg from "pg";
import {reduceCoordination,replayCoordination,appendCoordinationEvent} from "./protocol-fee-coordination.mjs";
import {readFixtureCoordination,tickFixtureCoordination} from "./protocol-fee-coordination-fixture.mjs";
import {storeFixturePayload,readFixturePayload} from "./protocol-fee-coordination-payload.fixture.mjs";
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
function successor(s,at=1320){
 const next={...s,epoch:String(BigInt(s.epoch)+1n),deadline:at+300,proofDigest:hash(s.proofDigest+":next"),voucherDigest:hash(s.voucherDigest+":next")};
 return {...event(next,"fixture_reauthorized",at),recovery:{fixture:true,ownerReview:true,canonical:true,confirmations:12,confirmedTimestamp:s.deadline,observedAt:at,settled:false,attempts:0,hashes:0,outcomes:0,nonceLatest:0,noncePending:0,previousProofDigest:s.proofDigest,previousVoucherDigest:s.voucherDigest}};
}
test("fixture generation replacement preserves history and requires fresh scope",()=>{
 const s=scope(),prior=[...path(s).slice(0,3),event(s,"expired",1300)],e=successor(s);
 const next=replayCoordination([...prior,e]);
 assert.equal(next.generation,2);assert.equal(next.revision,5);assert.equal(next.phase,"authorized");assert.deepEqual(next.scope,e.scope);
 assert.equal(next.paymentAuthorized,false);assert.equal(next.broadcast,false);assert.equal(next.retryAllowed,false);
 assert.deepEqual(next.usedDigests,[s.proofDigest,s.voucherDigest,e.scope.proofDigest,e.scope.voucherDigest]);
 assert.equal(replayCoordination(prior).phase,"expired_before_dispatch");
 assert.throws(()=>reduceCoordination(next,event(s,"reserve_claimed",1330)));
 const expiredAgain=reduceCoordination(next,event(e.scope,"expired",e.scope.deadline));
 const third=successor(e.scope,1640);
 assert.equal(reduceCoordination(expiredAgain,third).generation,3);
 assert.throws(()=>reduceCoordination(expiredAgain,{...third,scope:{...third.scope,proofDigest:s.proofDigest}}));
});
test("fixture recovery blocks missing approval, stale chain observations, replay and ambiguity",()=>{
 const s=scope(),expired=replayCoordination([...path(s).slice(0,3),event(s,"expired",1300)]),e=successor(s);
 for(const patch of [{fixture:false},{ownerReview:false},{canonical:false},{confirmations:11},{confirmedTimestamp:1299},{observedAt:1304},{observedAt:1321},{settled:true},{attempts:1},{hashes:1},{outcomes:1},{nonceLatest:1},{noncePending:1},{previousProofDigest:hash("other")}])assert.throws(()=>reduceCoordination(expired,{...e,recovery:{...e.recovery,...patch}}));
 for(const patch of [{jobId:randomUUID()},{epoch:"4"},{deadline:1510},{deadline:1621},{proofDigest:s.proofDigest},{voucherDigest:s.voucherDigest},{proofDigest:e.scope.voucherDigest}])assert.throws(()=>reduceCoordination(expired,{...e,scope:{...e.scope,...patch}}));
 assert.throws(()=>reduceCoordination(expired,event(e.scope,"authorized",1320)));
 for(const n of [2,4,6]){
  const uncertain=replayCoordination([...path(s).slice(0,n),event(s,"expired",1300)]);
  assert.equal(uncertain.phase,"reconciliation_required");assert.throws(()=>reduceCoordination(uncertain,e));
 }
 const submitted=replayCoordination([...path(s),event(s,"submitted",1160,hash("tx")),event(s,"confirmed",1400,hash("tx"))]);
 assert.throws(()=>reduceCoordination(submitted,successor(s,1410)));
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
  // End-to-end backend role simulation: no manual handoff, no real RPC or signing.
  const q=scope();await append(event(q,"authorized",1000),0);
  let now=1010;const calls=[];
  const payload=(role,kind,body)=>storeFixturePayload({pool,env,role,scope:q,kind,body});
  const load=(role,kind,scope=q)=>readFixturePayload({pool,env,role,scope,kind});
  const auth={fixture:true,token:"fixture:authorization"},voucher={fixture:true,token:"fixture:encrypted-voucher"};
  assert.equal((await payload("intake","authorization",auth)).status,"recorded");
  assert.equal((await payload("intake","authorization",auth)).status,"already_recorded");
  await assert.rejects(()=>payload("intake","authorization",{fixture:true,token:"fixture:changed"}));
  await assert.rejects(()=>payload("intake","authorization",{...auth,signature:"not-allowed"}));
  await assert.rejects(()=>payload("payment","voucher",voucher));
  await assert.rejects(()=>load("payment","authorization"));
  const adapters={
   reserve:async()=>{assert.deepEqual(await load("payment","authorization"),auth);calls.push("reserve");return {fixture:true,ok:true};},
   issue:async()=>{assert.deepEqual(await load("verifier","authorization"),auth);assert.equal((await payload("verifier","voucher",voucher)).status,"recorded");await assert.rejects(()=>load("verifier","voucher"));calls.push("issue");return {fixture:true,ok:true};},
   dispatch:async()=>{assert.deepEqual(await load("payment","authorization"),auth);assert.deepEqual(await load("payment","voucher"),voucher);await assert.rejects(()=>load("payment","voucher",{...q,proofDigest:hash("wrong-proof")}));calls.push("dispatch");return {fixture:true,ok:true,txHash:hash("fixture-tx")};}
  };
  const tick=(role,jobId=q.jobId,a=adapters)=>tickFixtureCoordination({pool,jobId,role,env,clock:()=>now,adapters:a});
  assert.equal((await tick("verifier")).status,"no_action");
  await Promise.all([tick("payment"),tick("payment")]);
  assert.deepEqual(calls,["reserve"]);now=1060;
  await Promise.all([tick("verifier"),tick("verifier")]);
  assert.deepEqual(calls,["reserve","issue"]);now=1150;
  await Promise.all([tick("payment"),tick("payment")]);
  assert.deepEqual(calls,["reserve","issue","dispatch"]);
  assert.equal((await tick("payment")).status,"no_action");
  const submitted=await readFixtureCoordination({pool,jobId:q.jobId,env});
  assert.equal(submitted.phase,"submitted");assert.equal(submitted.txHash,hash("fixture-tx"));
  await assert.rejects(()=>load("payment","voucher"));
  await assert.rejects(()=>pool.query("DELETE FROM nevo_robinhood.protocol_fee_coordination_payloads WHERE job_id=$1",[q.jobId]));
  assert.equal((await append(event(q,"confirmed",1400,submitted.txHash),submitted.revision)).state.phase,"confirmed");
  // An ambiguous adapter failure is not automatically retried after restart.
  const failed=scope();await append(event(failed,"authorized",1000),0);now=1010;
  let failures=0;const bad={reserve:async()=>{failures++;throw Error("fixture crash");}};
  assert.equal((await tick("payment",failed.jobId,bad)).status,"reconciliation_required");
  assert.equal((await tick("payment",failed.jobId,bad)).status,"no_action");
  assert.equal(failures,1);
  // A process crash between durable claim and adapter return also never retries.
  const crashed=scope();await append(event(crashed,"authorized",1000),0);
  await append(event(crashed,"reserve_claimed",1010),1);
  assert.equal((await tick("payment",crashed.jobId,bad)).status,"no_action");
  assert.equal(failures,1);
  const late=scope();await append(event(late,"authorized",1000),0);now=1171;
  assert.equal((await tick("payment",late.jobId,bad)).status,"insufficient_runway");
  assert.equal(failures,1);
  // One successor generation wins under the common lock; stale workers and
  // old payload readers cannot acquire authority for the new generation.
  const old=scope(),initial=event(old,"authorized",1000);
  await append(initial,0);
  await storeFixturePayload({pool,env,role:"intake",scope:old,kind:"authorization",body:{fixture:true,token:"fixture:old-generation"}});
  await append(event(old,"reserve_claimed",1010),1);
  await append(event(old,"reserved",1050),2);
  await append(event(old,"expired",1300),3);
  const replacement=successor(old),alternative=successor(old,1321);
  alternative.scope.proofDigest=hash("competing-proof");
  alternative.scope.voucherDigest=hash("competing-voucher");
  const race=await Promise.allSettled([append(replacement,4),append(alternative,4)]);
  assert.equal(race.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(race.filter(x=>x.status==="rejected").length,1);
  const current=await readFixtureCoordination({pool,jobId:old.jobId,env});
  assert.equal(current.generation,2);assert.equal(current.revision,5);
  const chosen=race[0].status==="fulfilled"?replacement:alternative;
  assert.equal((await append(chosen,4)).status,"already_recorded");
  await assert.rejects(()=>append({...chosen,recovery:{...chosen.recovery,ownerReview:false}},4));
  await assert.rejects(()=>append(event(old,"reserve_claimed",1330),5));
  await storeFixturePayload({pool,env,role:"intake",scope:current.scope,kind:"authorization",body:{fixture:true,token:"fixture:new-generation"}});
  await append(event(current.scope,"reserve_claimed",1330),5);
  await assert.rejects(()=>readFixturePayload({pool,env,role:"payment",scope:old,kind:"authorization"}));
  assert.deepEqual(await readFixturePayload({pool,env,role:"payment",scope:current.scope,kind:"authorization"}),{fixture:true,token:"fixture:new-generation"});
  const history=await pool.query("SELECT event FROM nevo_robinhood.protocol_fee_coordination_events WHERE job_id=$1 ORDER BY revision",[old.jobId]);
  assert.equal(history.rows[0].event.scope.proofDigest,old.proofDigest);
  assert.equal(history.rows[3].event.type,"expired");
  assert.equal(history.rows[4].event.recovery.previousProofDigest,old.proofDigest);
  const payloadCount=await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_coordination_payloads WHERE job_id=$1",[old.jobId]);
  assert.equal(payloadCount.rows[0].n,2);


 }finally{await pool.end();}
});
