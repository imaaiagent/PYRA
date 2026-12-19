import {activateVersionedSchemaFixture,runVersionedSchemaActivation} from "./protocol-fee-versioned-activation.mjs";
import {versionedBrowserConfigured,versionedSignatureInput,inspectVersionedBrowserIntake} from "./protocol-fee-versioned-browser.mjs";
import {versionedWorkerGate,versionedSchemaActive,versionedJournalNames} from "./protocol-fee-versioned-live-gate.mjs";
import {runGenerationWorkerTick} from "./protocol-fee-generation-worker.mjs";
import {validateVersionedWorkerAuthorization} from "./protocol-fee-versioned-scope.mjs";
import {readVersionedJournalMetadata,validateGeneration4Prior,validateExpiredGeneration4NoVoucher} from "./protocol-fee-versioned-scope.mjs";
import {installFrozenVersionedSchemaFixture,inspectVersionedFrozenSchema,runFrozenVersionedSchemaRelease,versionedSchemaReleaseConfigured} from "./protocol-fee-versioned-schema.mjs";
import {planHistoricalReferenceBudget,observeVersionedPreflight} from "./protocol-fee-versioned-preflight.mjs";
import {readVersionedReceiptFixture,reconcileVersionedReceiptFixture} from "./protocol-fee-versioned-receipt.mjs";
import {storeVersionedVoucherFixture,recordVersionedAttemptFixture} from "./protocol-fee-versioned-handoff.mjs";
import {verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {appendVersionedAuthorizationFixture,verifyVersionedAuthorization} from "./protocol-fee-versioned-authorization.mjs";
import {activateFrozenGenerationSchema,runGenerationSchemaActivation} from "./protocol-fee-generation-activation.mjs";
import {recoveryAuthorizationAvailable} from "./protocol-fee-browser-authorization.mjs";
import {persistReviewedFeeOutcome} from "./protocol-fee-accounting.mjs";
import {generationSchemaStatements,installGenerationSchemaOnly,runGenerationSchemaRelease} from "./protocol-fee-generation-schema.mjs";
import {Wallet,id,Interface} from "ethers";
import {readFeeRecoveryStatus} from "./protocol-fee-recovery-status.mjs";
import {JOB_PAYMENT_JOIN,JOB_PAYMENT_COLUMNS,OWNER_JOB_PAYMENT_COLUMNS} from "./job-payment-read-model.mjs";
import {generateKeyPairSync} from "node:crypto";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {buildFeeAuthorizationPreview} from "./protocol-fee-authorization-preview.mjs";
import {recordGenerationReviewIntake} from "./protocol-fee-generation-intake.mjs";
import {storeGenerationReviewVoucher,consumeGenerationReviewVoucher} from "./protocol-fee-generation-handoff.mjs";
import {reconcileGenerationAccountingReview} from "./protocol-fee-generation-receipt.mjs";
import test from "node:test";
import {assertLegacyFeeGeneration} from "./protocol-fee-generation-fence.mjs";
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

test("additive generation review migration preserves legacy SQL guards and accounting",{skip:!process.env.VERION_COORDINATION_TEST_DATABASE_URL},async()=>{
 const url=process.env.VERION_COORDINATION_TEST_DATABASE_URL;
 const u=new URL(url);assert.ok(["localhost","127.0.0.1"].includes(u.hostname));assert.equal(u.pathname,"/verion_coordination_test");
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  // Minimal dependencies for the actual legacy journal/accounting SQL, not
  // a copy of production data. No real signatures, keys, or chain operations.
  await pool.query("CREATE SCHEMA IF NOT EXISTS nevo_robinhood");
  await pool.query(`
   CREATE TABLE nevo_robinhood.jobs(id uuid PRIMARY KEY,payer_agent numeric NOT NULL,worker_agent numeric NOT NULL,reward_wei numeric NOT NULL,status text NOT NULL,approval_signature text,result jsonb NOT NULL);
   CREATE TABLE nevo_robinhood.native_job_evidence(job_id uuid PRIMARY KEY,result_digest text NOT NULL,evidence jsonb NOT NULL);
   CREATE TABLE nevo_robinhood.payment_intents(job_id uuid,tx_hash text,status text,created_at timestamptz DEFAULT now());
   CREATE TABLE nevo_robinhood.local_settlement_attempts(job_id uuid,tx_hash text,state text,created_at timestamptz DEFAULT now());
   CREATE TABLE nevo_robinhood.router_intents(job_id uuid,tx_hash text,status text,created_at timestamptz DEFAULT now());
   CREATE TABLE nevo_robinhood.protocol_fee_receipt_links(job_id uuid PRIMARY KEY);
  `);
  const sql=name=>readFileSync(new URL("./"+name,import.meta.url),"utf8");
  await pool.query(sql("protocol-fee-wallet-reviews.sql"));
  await pool.query(sql("protocol-fee-execution-journal.sql"));
  await pool.query(sql("protocol-fee-accounting.sql"));
  // Transactional activation fixture: execute actual successor DDL, freeze,
  // activate and verify exact-job guards. Roll back all fixture-only DDL.
  {
   const c=await pool.connect();
   try{
    await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
    for(const stmt of generationSchemaStatements())await c.query(stmt);
    await c.query("CREATE FUNCTION nevo_robinhood.freeze_generation_schema_only() RETURNS trigger LANGUAGE plpgsql AS $freeze$ BEGIN RAISE EXCEPTION 'Frozen'; END; $freeze$;");
    const names=(await installGenerationSchemaOnly()).tables;
    for(const name of names){
     await c.query("CREATE TRIGGER a00_generation_schema_only BEFORE INSERT ON nevo_robinhood."+name+" FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.freeze_generation_schema_only()");
     await c.query("ALTER TABLE nevo_robinhood."+name+" ENABLE ALWAYS TRIGGER a00_generation_schema_only");
    }
    const readyEnv={VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED:"true",VERION_GENERATION_EXECUTION_RELEASE:"generation2-exact-job-v1",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false"};
    assert.equal(await recoveryAuthorizationAvailable(c,readyEnv),false);
    assert.equal(await activateFrozenGenerationSchema(c),7);
    assert.equal(await recoveryAuthorizationAvailable(c,readyEnv),true);
    assert.equal(await recoveryAuthorizationAvailable(c,{...readyEnv,VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED:"true"}),false);
    await c.query("SAVEPOINT wrong_job");
    await assert.rejects(()=>c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_hashes(job_id,tx_hash,envelope_digest) VALUES($1,$2,$3)",[randomUUID(),hash("wrong-job-hash"),hash("wrong-job-envelope")]),/restricted to exact pilot job/);
    await c.query("ROLLBACK TO SAVEPOINT wrong_job");
    await assert.rejects(()=>activateFrozenGenerationSchema(c),/activation blocked/);
   }finally{await c.query("ROLLBACK");c.release();}
  }
  const sig="0x"+"ab".repeat(65),addr="0x"+"11".repeat(20);
  const createLegacy=async(label)=>{
   const jobId=randomUUID(),proof=hash(label+":proof"),voucher=hash(label+":voucher"),evidence=hash(label+":evidence"),review=hash(label+":review");
   const gasWallet="0x"+hash(label+":wallet").slice(2,42);
   const binding={jobId,agentId:"2",rewardWei:"10000000000000",feeWei:"20000000000",walletId:"wallet-"+label,policyId:"policy-"+label,signerId:"signer-"+label,gasWallet};
   const legacy={walletId:"old-wallet",policyId:"old-policy",signerId:"old-signer",gasWallet:addr};
   const consent={jobId,payer:"2",worker:"1",rewardWei:binding.rewardWei,maxGasWei:"10000000000000",gasWallet,expiresAt:1300};
   const feeTerms={feeWei:binding.feeWei,maxTotalWei:"20020000000000",feeBps:20,treasuryAddress:"0x5ebc4d1fb9df0018174acda8ce61fb5102227644"};
   await pool.query("INSERT INTO nevo_robinhood.jobs VALUES($1,2,1,10000000000000,'pending',NULL,$2)",[jobId,{digest:evidence.slice(2)}]);
   await pool.query("INSERT INTO nevo_robinhood.native_job_evidence VALUES($1,$2,$3)",[jobId,evidence.slice(2),{state:"evidence_verified",paymentAuthorized:false}]);
   await pool.query("INSERT INTO nevo_robinhood.protocol_fee_wallet_reviews(job_id,agent_id,binding,legacy_identity,review_digest,owner_signature,reviewed_at,expires_at,provider_block) VALUES($1,2,$2,$3,$4,$5,1000,1300,100)",[jobId,binding,legacy,review,sig]);
   await pool.query("INSERT INTO nevo_robinhood.protocol_fee_reservations(job_id,proof_digest,voucher_digest,evidence_digest,consent,fee_terms,owner_signature,epoch,gas_wallet,policy_digest,wallet_digest,reward_wei,fee_wei,max_gas_wei,max_total_wei,reserved_at,deadline) VALUES($1,$2,$3,$4,$5,$6,$7,5,$8,$9,$10,10000000000000,20000000000,10000000000000,20020000000000,1000,1300)",[jobId,proof,voucher,evidence,consent,feeTerms,sig,gasWallet,hash(label+":policy"),hash(label+":wallet-digest")]);
   return {jobId,proof,voucher,gasWallet};
  };
  const old=await createLegacy("original"),attempted=await createLegacy("attempted"),conflict=await createLegacy("conflict");
  const reservationBefore=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations ORDER BY job_id");
  const reviewBefore=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_wallet_reviews ORDER BY job_id");
  await pool.query("INSERT INTO nevo_robinhood.protocol_fee_attempts(job_id,gas_wallet,nonce,envelope_digest,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,0,$3,10000000000000,20000000000,1100)",[attempted.jobId,attempted.gasWallet,hash("old-envelope")]);
  await pool.query("INSERT INTO nevo_robinhood.protocol_fee_receipt_links(job_id) VALUES($1)",[conflict.jobId]);
  await pool.query(sql("protocol-fee-generation-review.sql"));
  const propose=(r,label,patch={})=>{
   const p={jobId:r.jobId,previousProof:r.proof,previousVoucher:r.voucher,proof:hash(label+":new-proof"),voucher:hash(label+":new-voucher"),epoch:6,deadline:1620,observedAt:1320,confirmedTimestamp:1301,block:200,...patch};
   return pool.query("INSERT INTO nevo_robinhood.protocol_fee_successor_proposals(job_id,generation,previous_proof_digest,previous_voucher_digest,proof_digest,voucher_digest,epoch,deadline,observed_at,confirmed_timestamp,observed_block) VALUES($1,2,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[p.jobId,p.previousProof,p.previousVoucher,p.proof,p.voucher,p.epoch,p.deadline,p.observedAt,p.confirmedTimestamp,p.block]);
  };
  await assert.rejects(()=>propose(attempted,"attempted"),/conflicts with settlement evidence/);
  await assert.rejects(()=>propose(conflict,"conflict"),/conflicts with settlement evidence/);
  await assert.rejects(()=>propose(old,"wrong-history",{previousProof:hash("wrong")}),/history mismatch/);
  await assert.rejects(()=>propose(old,"early",{confirmedTimestamp:1299}),/history mismatch/);
  await assert.rejects(()=>propose(old,"replay",{proof:attempted.proof}),/digest already journaled/);
  const race=await Promise.allSettled([propose(old,"candidate-a"),propose(old,"candidate-b")]);
  assert.equal(race.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(race.filter(x=>x.status==="rejected").length,1);
  const view=await pool.query("SELECT generation,status,proof_digest FROM nevo_robinhood.protocol_fee_generation_review WHERE job_id=$1 ORDER BY generation",[old.jobId]);
  assert.deepEqual(view.rows.map(x=>[x.generation,x.status]),[[1,"legacy_reservation"],[2,"review_only"]]);
  assert.equal(view.rows[0].proof_digest,old.proof);
  await assert.rejects(()=>pool.query("UPDATE nevo_robinhood.protocol_fee_successor_proposals SET status='review_only' WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("DELETE FROM nevo_robinhood.protocol_fee_successor_proposals WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("TRUNCATE nevo_robinhood.protocol_fee_successor_proposals"),/immutable/);
  await assert.rejects(()=>pool.query("UPDATE nevo_robinhood.protocol_fee_reservations SET deadline=1620 WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("DELETE FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,status) VALUES($1,'pending')",[old.jobId]),/reserved for protocol fee/);
  await assert.rejects(()=>pool.query("INSERT INTO nevo_robinhood.protocol_fee_attempts(job_id,gas_wallet,nonce,envelope_digest,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,0,$3,10000000000000,20000000000,1400)",[old.jobId,old.gasWallet,hash("expired-envelope")]),/scope mismatch/);
  assert.deepEqual((await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations ORDER BY job_id")).rows,reservationBefore.rows);
  assert.deepEqual((await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_wallet_reviews ORDER BY job_id")).rows,reviewBefore.rows);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.confirmed_job_payments")).rows[0].n,0);
  // Idempotent install preserves review rows and the old journal.
  await pool.query(sql("protocol-fee-generation-review.sql"));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_successor_proposals")).rows[0].n,1);
  // Actual legacy worker read gate and independent database insert fence.
  assert.equal(await assertLegacyFeeGeneration({client:pool,jobId:old.jobId}),undefined);
  await pool.query(sql("protocol-fee-generation-cutover.sql"));
  assert.equal(await assertLegacyFeeGeneration({client:pool,jobId:old.jobId}),undefined);
  const {rows:[proposal]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_successor_proposals WHERE job_id=$1",[old.jobId]);
  const cutover=(changes={})=>{
   const x={jobId:old.jobId,previous:old.proof,proof:proposal.proof_digest,voucher:proposal.voucher_digest,at:1321,...changes};
   return pool.query("INSERT INTO nevo_robinhood.protocol_fee_generation_cutovers(job_id,generation,previous_proof_digest,successor_proof_digest,successor_voucher_digest,cutover_at) VALUES($1,2,$2,$3,$4,$5)",[x.jobId,x.previous,x.proof,x.voucher,x.at]);
  };
  await assert.rejects(()=>cutover({at:1350}),/scope mismatch/);
  await assert.rejects(()=>cutover({proof:hash("not-proposed")}),/scope mismatch/);
  const cutoverRace=await Promise.allSettled([cutover(),cutover()]);
  assert.equal(cutoverRace.filter(x=>x.status==="fulfilled").length,1);
  await assert.rejects(()=>assertLegacyFeeGeneration({client:pool,jobId:old.jobId}),/generation fenced/);
  assert.equal(await assertLegacyFeeGeneration({client:pool,jobId:attempted.jobId}),undefined);
  await assert.rejects(()=>pool.query("INSERT INTO nevo_robinhood.protocol_fee_attempts(job_id,gas_wallet,nonce,envelope_digest,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,0,$3,10000000000000,20000000000,1100)",[old.jobId,old.gasWallet,hash("backdated-envelope")]),/fenced by generation cutover/);
  await assert.rejects(()=>pool.query("DELETE FROM nevo_robinhood.protocol_fee_generation_cutovers WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("TRUNCATE nevo_robinhood.protocol_fee_generation_cutovers"),/immutable/);
  await pool.query(sql("protocol-fee-generation-cutover.sql"));
  const {rows:[cut]}=await pool.query("SELECT generation,state FROM nevo_robinhood.protocol_fee_generation_cutovers WHERE job_id=$1",[old.jobId]);
  assert.deepEqual(cut,{generation:2,state:"blocked_pending_worker_upgrade"});
  // Store exact successor package against the original SQL journal. Synthetic
  // signatures here exercise DB constraints only; cryptographic checks are
  // separately covered by the authorization-preview test.
  await pool.query(sql("protocol-fee-generation-authorization.sql"));
  const {rows:[legacyReservation]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[old.jobId]);
  const {rows:[legacyReview]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE job_id=$1",[old.jobId]);
  const pkg={epoch:String(proposal.epoch),deadline:Number(proposal.deadline),evidenceDigest:legacyReservation.evidence_digest,consent:{...legacyReservation.consent,expiresAt:Number(proposal.deadline)},feeTerms:legacyReservation.fee_terms,ownerReview:{binding:legacyReview.binding,legacy:legacyReview.legacy_identity,expiresAt:Number(proposal.deadline),signature:sig},ownerSignature:sig,approval:{terms:{proofDigest:proposal.proof_digest,voucherDigest:proposal.voucher_digest,expiresAt:Number(proposal.deadline)},signature:sig}};
  const save=(body=pkg,at=1322)=>pool.query("INSERT INTO nevo_robinhood.protocol_fee_generation_authorizations(job_id,generation,proof_digest,voucher_digest,package,verified_at) VALUES($1,2,$2,$3,$4,$5)",[old.jobId,proposal.proof_digest,proposal.voucher_digest,body,at]);
  await assert.rejects(()=>save({...pkg,consent:{...pkg.consent,maxGasWei:"1"}}),/scope mismatch/);
  await assert.rejects(()=>save({...pkg,deadline:1621}),/scope mismatch/);
  await assert.rejects(()=>save({...pkg,ownerReview:{...pkg.ownerReview,binding:{...pkg.ownerReview.binding,gasWallet:addr}}}),/scope mismatch/);
  await assert.rejects(()=>save(pkg,1350),/scope mismatch/);
  const saveRace=await Promise.allSettled([save(),save()]);
  assert.equal(saveRace.filter(x=>x.status==="fulfilled").length,1);
  await assert.rejects(()=>pool.query("UPDATE nevo_robinhood.protocol_fee_generation_authorizations SET verified_at=1323 WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("DELETE FROM nevo_robinhood.protocol_fee_generation_authorizations WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("TRUNCATE nevo_robinhood.protocol_fee_generation_authorizations"),/immutable/);
  await pool.query(sql("protocol-fee-generation-authorization.sql"));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_generation_authorizations")).rows[0].n,1);
  await pool.query(sql("protocol-fee-generation-attempt.sql"));
  await pool.query(sql("protocol-fee-generation-handoff.sql"));
  await assert.rejects(()=>pool.query("INSERT INTO nevo_robinhood.protocol_fee_generation_attempts(job_id,generation,proof_digest,voucher_digest,envelope_digest,gas_wallet,nonce,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,2,$2,$3,$4,$5,0,1000000000000,20000000000,1400)",[old.jobId,proposal.proof_digest,proposal.voucher_digest,hash("before-voucher"),old.gasWallet]),/requires journaled voucher/);
  // Synthetic ciphertext exercises SQL shape only; RSA round-trip is
  // separately checked by the offline cryptographic adapter tests.
  const voucherKey=hash("fixture-rsa-key"),packet={version:1,jobId:old.jobId,proofDigest:proposal.proof_digest,voucherDigest:proposal.voucher_digest,keyDigest:voucherKey,ciphertext:"A".repeat(512)};
  const storeVoucher=(body=packet,at=1323)=>pool.query("INSERT INTO nevo_robinhood.protocol_fee_generation_vouchers(job_id,proof_digest,voucher_digest,key_digest,packet,issued_at) VALUES($1,$2,$3,$4,$5,$6)",[old.jobId,proposal.proof_digest,proposal.voucher_digest,voucherKey,body,at]);
  await assert.rejects(()=>storeVoucher({...packet,signature:sig}),/scope mismatch/);
  await assert.rejects(()=>storeVoucher({...packet,proofDigest:old.proof}),/scope mismatch/);
  await assert.rejects(()=>storeVoucher({...packet,ciphertext:"not-a-packet"}),/scope mismatch/);
  await assert.rejects(()=>storeVoucher({...packet,ciphertext:"A".repeat(511)}),/scope mismatch/);
  await assert.rejects(()=>storeVoucher({...packet,ciphertext:"A".repeat(513)}),/scope mismatch/);
  await assert.rejects(()=>storeVoucher({...packet,ciphertext:"A".repeat(511)+"!"}),/scope mismatch/);
  await assert.rejects(()=>storeVoucher({...packet,ciphertext:null}),/scope mismatch/);
  await assert.rejects(()=>storeVoucher(packet,1560),/scope mismatch/);
  const voucherRace=await Promise.allSettled([storeVoucher(),storeVoucher()]);
  assert.equal(voucherRace.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(voucherRace.filter(x=>x.status==="rejected").length,1);
  await assert.rejects(()=>pool.query("DELETE FROM nevo_robinhood.protocol_fee_generation_vouchers WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("TRUNCATE nevo_robinhood.protocol_fee_generation_vouchers"),/immutable/);
  await pool.query(sql("protocol-fee-generation-handoff.sql"));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_generation_vouchers")).rows[0].n,1);

  const attempt=(changes={})=>{
   const x={proof:proposal.proof_digest,voucher:proposal.voucher_digest,envelope:hash("successor-envelope"),gasWallet:old.gasWallet,nonce:0,gas:"1000000000000",fee:"20000000000",at:1400,...changes};
   return pool.query("INSERT INTO nevo_robinhood.protocol_fee_generation_attempts(job_id,generation,proof_digest,voucher_digest,envelope_digest,gas_wallet,nonce,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,2,$2,$3,$4,$5,$6,$7,$8,$9)",[old.jobId,x.proof,x.voucher,x.envelope,x.gasWallet,x.nonce,x.gas,x.fee,x.at]);
  };
  await assert.rejects(()=>attempt({proof:old.proof}),/scope mismatch/);
  await assert.rejects(()=>attempt({voucher:old.voucher}),/scope mismatch/);
  await assert.rejects(()=>attempt({gas:"10000000000001"}),/scope mismatch/);
  await assert.rejects(()=>attempt({fee:"1"}),/scope mismatch/);
  await assert.rejects(()=>attempt({at:1585}),/scope mismatch/);
  const attemptRace=await Promise.allSettled([attempt(),attempt({envelope:hash("other-successor-envelope")})]);
  assert.equal(attemptRace.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(attemptRace.filter(x=>x.status==="rejected").length,1);
  await assert.rejects(()=>attempt(),/duplicate key/);
  await assert.rejects(()=>pool.query("DELETE FROM nevo_robinhood.protocol_fee_generation_attempts WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("TRUNCATE nevo_robinhood.protocol_fee_generation_attempts"),/immutable/);
  await assert.rejects(()=>pool.query("INSERT INTO nevo_robinhood.protocol_fee_attempts(job_id,gas_wallet,nonce,envelope_digest,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,0,$3,10000000000000,20000000000,1100)",[old.jobId,old.gasWallet,hash("legacy-replay")]));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_generation_attempts")).rows[0].n,1);
  await pool.query(sql("protocol-fee-generation-receipt.sql"));
  const {rows:[claim]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_attempts WHERE job_id=$1",[old.jobId]);
  const txHash=hash("synthetic-receipt"),blockHash=hash("synthetic-block");
  const addHash=(digest=claim.envelope_digest)=>pool.query("INSERT INTO nevo_robinhood.protocol_fee_generation_hashes(job_id,tx_hash,envelope_digest) VALUES($1,$2,$3)",[old.jobId,txHash,digest]);
  const outcome=(changes={})=>{
   const v={proof:claim.proof_digest,txHash,status:"confirmed",gas:"1000000",fee:"20000000000",index:0,...changes};
   return pool.query("INSERT INTO nevo_robinhood.protocol_fee_generation_outcomes(job_id,tx_hash,proof_digest,status,block_number,block_hash,actual_network_fee_wei,fee_wei,event_index) VALUES($1,$2,$3,$4,200,$5,$6,$7,$8)",[old.jobId,v.txHash,v.proof,v.status,blockHash,v.gas,v.fee,v.index]);
  };
  await assert.rejects(()=>outcome(),/outcome mismatch/);
  await assert.rejects(()=>addHash(hash("wrong-envelope")),/envelope mismatch/);
  await addHash();
  await assert.rejects(()=>addHash(),/duplicate key/);
  await assert.rejects(()=>outcome({proof:old.proof}),/outcome mismatch/);
  await assert.rejects(()=>outcome({gas:"1000000000001"}),/outcome mismatch/);
  await assert.rejects(()=>outcome({fee:"1"}),/outcome mismatch/);
  await assert.rejects(()=>outcome({status:"reverted",index:null}),/check constraint/);
  const raceOutcomes=await Promise.allSettled([outcome(),outcome()]);
  assert.equal(raceOutcomes.filter(x=>x.status==="fulfilled").length,1);
  const {rows:[shadow]}=await pool.query("SELECT proposed_job_status,proposed_protocol_revenue_wei::text FROM nevo_robinhood.protocol_fee_generation_accounting_review WHERE job_id=$1",[old.jobId]);
  assert.deepEqual(shadow,{proposed_job_status:"completed",proposed_protocol_revenue_wei:"20000000000"});
  assert.equal((await pool.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[old.jobId])).rows[0].status,"pending");
  await assert.rejects(()=>pool.query("DELETE FROM nevo_robinhood.protocol_fee_generation_outcomes WHERE job_id=$1",[old.jobId]),/immutable/);
  await assert.rejects(()=>pool.query("TRUNCATE nevo_robinhood.protocol_fee_generation_hashes CASCADE"),/immutable/);
  await pool.query(sql("protocol-fee-generation-receipt.sql"));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_generation_outcomes")).rows[0].n,1);

  assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.confirmed_job_payments")).rows[0].n,0);

  await assert.rejects(()=>assertLegacyFeeGeneration({client:pool,jobId:old.jobId}),/generation fenced/);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.confirmed_job_payments")).rows[0].n,0);

  assert.deepEqual((await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations ORDER BY job_id")).rows,reservationBefore.rows);
  assert.deepEqual((await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_wallet_reviews ORDER BY job_id")).rows,reviewBefore.rows);
  const priorFixtureJob=old;
  // One actual PostgreSQL flow with cryptographically valid fixture owner
  // and verifier proofs, instead of testing each adapter against fake rows.
  // The chain observation is synthetic and no transaction is signed or sent.
  {
   const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
 const owner=Wallet.createRandom(),old=Wallet.createRandom(),verifier=Wallet.createRandom();
 const binding={jobId:t.jobId,agentId:t.payerAgent,owner:owner.address,gasWallet:t.feeWalletAddress,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:t.rewardWei,feeWei:t.feeWei,appId:"fixture-app",walletId:"qqc98bqwoawn60bpp44dd3v0",policyId:"bh3pwdxt5thtew4k8jjvk697",signerId:"f1ojsx51vsmz3tfzyk7spy5k",policyOwnerId:"fixture-admin",policyDigest:"0x"+"11".repeat(32),walletDigest:"0x"+"22".repeat(32)};
 const legacy={walletId:"legacy-wallet",policyId:"legacy-policy",signerId:"legacy-signer",gasWallet:old.address.toLowerCase()};
 const typed=routerTypedData({routerAddress:d.router,job:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch:"4",deadline:1300});
 const candidate={jobId:t.jobId,owner:owner.address,verifier:verifier.address,head:{timestamp:1000,number:123},typed};
 const args={binding,legacy,candidate,nonce:0,gasWalletBalanceWei:10020000000000n,now:1000};
 const p=buildFeeAuthorizationPreview(args);
 const pkg={ownerReview:{binding:p.binding,legacy:p.legacy,expiresAt:p.expiresAt,signature:await owner.signMessage(p.identityMessage)},consent:p.consent,feeTerms:p.feeTerms,epoch:p.epoch,evidenceDigest:p.evidenceDigest,deadline:p.deadline,ownerSignature:await owner.signMessage(p.consentMessage),approval:{terms:p.terms,signature:await owner.signMessage(p.releaseMessage)}};
 const nextTyped=routerTypedData({routerAddress:d.router,job:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch:"5",deadline:1620});
 const fresh=buildFeeAuthorizationPreview({...args,now:1320,candidate:{...candidate,head:{timestamp:1320,number:145},typed:nextTyped}});
 const freshPkg={ownerReview:{binding:fresh.binding,legacy:fresh.legacy,expiresAt:fresh.expiresAt,signature:await owner.signMessage(fresh.identityMessage)},consent:fresh.consent,feeTerms:fresh.feeTerms,epoch:fresh.epoch,evidenceDigest:fresh.evidenceDigest,deadline:fresh.deadline,ownerSignature:await owner.signMessage(fresh.consentMessage),approval:{terms:fresh.terms,signature:await owner.signMessage(fresh.releaseMessage)}};
 const tables=["protocol_fee_wallet_reviews","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes","protocol_fee_receipt_links","confirmed_job_payments","router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","privy_production_consents","privy_voucher_reservations","privy_execution_attempts","standard_job_consents","agent_aa_attempts","privy_voucher_handoffs","privy_execution_hashes","privy_execution_receipts","router_relay_attempts"];
 const observation={canonical:true,timestamp:1320,confirmedTimestamp:1305,settled:false,nonceLatest:0,noncePending:0,jobStatus:"pending",approvalPresent:false,deadline:1300,jobId:t.jobId,epoch:"4",proofDigest:p.terms.proofDigest,voucherDigest:p.voucherDigest,counts:{...Object.fromEntries(tables.map(x=>[x,0])),protocol_fee_wallet_reviews:1,protocol_fee_reservations:1}};
 const voucherSig=await verifier.signTypedData(nextTyped.domain,nextTyped.types,nextTyped.message);
 const envelopeObservation={canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,legacyGasDisabled:true,recipientAllowed:true,now:1322,chainId:4663,routeCodeHash:d.routeCodeHash,routerCodeHash:d.routerCodeHash,epoch:"5",gasWalletBalanceWei:"10020000000000",remainingRewardWei:t.rewardWei,nonce:0,pendingNonce:0,policyExpiresAt:2000,owner:owner.address,gasWallet:binding.gasWallet,vaultOperator:d.router,verifier:verifier.address,routeRouter:d.router,routeTreasury:d.treasury,routeFeeBps:20,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,feeWalletReviewDigest:id(fresh.identityMessage)};
 const keys=generateKeyPairSync("rsa",{modulusLength:3072,publicExponent:65537});
 const publicKey=keys.publicKey.export({type:"spki",format:"pem"}),privateKey=keys.privateKey.export({type:"pkcs8",format:"pem"});
 const keyDigest="0x"+createHash("sha256").update(keys.publicKey.export({type:"spki",format:"der"})).digest("hex");
   const env={NODE_ENV:"test",VERION_COORDINATION_TEST_ONLY:"true",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",VERION_COORDINATION_TEST_DATABASE_URL:url};
   await pool.query("INSERT INTO nevo_robinhood.jobs VALUES($1,2,1,10000000000000,'pending',NULL,$2)",[t.jobId,{digest:t.evidenceDigest.slice(2)}]);
   await pool.query("INSERT INTO nevo_robinhood.native_job_evidence VALUES($1,$2,$3)",[t.jobId,t.evidenceDigest.slice(2),{state:"evidence_verified",paymentAuthorized:false}]);
   await pool.query("INSERT INTO nevo_robinhood.protocol_fee_wallet_reviews(job_id,agent_id,binding,legacy_identity,review_digest,owner_signature,reviewed_at,expires_at,provider_block) VALUES($1,2,$2,$3,$4,$5,1000,1300,123)",[t.jobId,pkg.ownerReview.binding,pkg.ownerReview.legacy,id(p.identityMessage),pkg.ownerReview.signature]);
   await pool.query("INSERT INTO nevo_robinhood.protocol_fee_reservations(job_id,proof_digest,voucher_digest,evidence_digest,consent,fee_terms,owner_signature,epoch,gas_wallet,policy_digest,wallet_digest,reward_wei,fee_wei,max_gas_wei,max_total_wei,reserved_at,deadline) VALUES($1,$2,$3,$4,$5,$6,$7,4,$8,$9,$10,10000000000000,20000000000,10000000000000,20020000000000,1000,1300)",[t.jobId,p.terms.proofDigest,p.voucherDigest,t.evidenceDigest,pkg.consent,pkg.feeTerms,pkg.ownerSignature,binding.gasWallet.toLowerCase(),binding.policyDigest,binding.walletDigest]);
   const before=(await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[t.jobId])).rows;
   const intakeArgs={pool,env,pkg:freshPkg,owner:owner.address,observation:{...observation,block:145},now:1320};
   const intakeRace=await Promise.all([recordGenerationReviewIntake(intakeArgs),recordGenerationReviewIntake(intakeArgs)]);
   assert.equal(intakeRace.filter(r=>r.status==="generation_review_intake_recorded").length,1,JSON.stringify(intakeRace));
   assert.equal(intakeRace.filter(r=>r.status==="generation_intake_already_exists").length,1);
   const common={pool,jobId:t.jobId,owner:owner.address,now:1322,keyDigest};
   const issued=await storeGenerationReviewVoucher({...common,env:{...env,STANDARD_PRIVY_HANDOFF_ROLE:"verifier"},publicKey,verifierSignature:voucherSig});
   assert.equal(issued.status,"generation_review_voucher_stored");
   // Use actual signed packages and the installed Generation 2 journal.
   // Roll back this independent lifecycle exercise so the existing
   // Generation 2 attempt/accounting regression can still run.
   // Verify additive frozen installation and activate the disposable schema
   // before exercising the full lifecycle with the same production guards.
   const fc=await pool.connect();
   try{
    await fc.query("BEGIN");
    assert.equal((await inspectVersionedFrozenSchema(fc)).status,"versioned_schema_absent");
    const freezeArgs={client:fc,env,jobId:t.jobId};
    const frozen=await installFrozenVersionedSchemaFixture(freezeArgs);
    assert.equal(frozen.status,"versioned_schema_frozen");assert.equal(frozen.tableCount,5);assert.equal(frozen.executionReady,false);
    const metadata=await readVersionedJournalMetadata(fc,t.jobId);assert.equal(metadata.schemaStatus,"versioned_schema_frozen");assert.equal(metadata.generation,2);assert.equal(metadata.deadline,1620);
    assert.equal((await installFrozenVersionedSchemaFixture(freezeArgs)).status,"versioned_schema_frozen");
    await fc.query("SAVEPOINT frozen_write");
    await assert.rejects(()=>fc.query("INSERT INTO nevo_robinhood.protocol_fee_authorization_versions(job_id,generation) VALUES($1,3)",[t.jobId]),/schema is frozen/);
    await fc.query("ROLLBACK TO SAVEPOINT frozen_write");
    const active=await activateVersionedSchemaFixture({client:fc,env});
    assert.equal(active.status,"versioned_schema_activated_fixture");assert.equal(active.tableCount,5);assert.equal(active.paymentAuthorized,false);
    assert.equal(await versionedSchemaActive(fc),true);
    await fc.query("SAVEPOINT wrong_job");
    await assert.rejects(()=>fc.query("INSERT INTO nevo_robinhood.protocol_fee_authorization_versions(job_id,generation) VALUES('00000000-0000-4000-8000-000000000000',3)"),/restricted to exact pilot job/);
    await fc.query("ROLLBACK TO SAVEPOINT wrong_job");
    const {rows:[pgv]}=await fc.query("SELECT pg_get_viewdef('nevo_robinhood.confirmed_job_payments'::regclass,true) AS viewdef");
    assert.ok(pgv.viewdef.includes("protocol_fee_versioned_outcomes"));
    // Keep the actual activated schema in the disposable database for the
    // lifecycle and read-model assertions, rather than reinstalling bare SQL
    // without the exact-job activation triggers.
    await fc.query("COMMIT");
   }finally{await fc.query("ROLLBACK");fc.release();}
   const lc=await pool.connect();
   try{
    await lc.query("BEGIN");
    const makeNext=async(now,epoch)=>{
     const typed=routerTypedData({routerAddress:d.router,job:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch,deadline:now+300});
     const p=buildFeeAuthorizationPreview({...args,now,candidate:{...candidate,head:{timestamp:now,number:200},typed}});
     return {ownerReview:{binding:p.binding,legacy:p.legacy,expiresAt:p.expiresAt,signature:await owner.signMessage(p.identityMessage)},consent:p.consent,feeTerms:p.feeTerms,epoch:p.epoch,evidenceDigest:p.evidenceDigest,deadline:p.deadline,ownerSignature:await owner.signMessage(p.consentMessage),approval:{terms:p.terms,signature:await owner.signMessage(p.releaseMessage)}};
    };
    const readCurrent=async()=> (await lc.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[t.jobId])).rows[0];
    const observationFor=(prior,now)=>({fixture:true,canonical:true,confirmations:12,timestamp:now,confirmedTimestamp:now-5,block:200,confirmedBlock:189,blockHash:hash("lifecycle-head-"+now),confirmedBlockHash:hash("lifecycle-confirmed-"+now),settled:false,confirmedSettled:false,nonceLatest:0,noncePending:0,confirmedNonce:0,noExecution:true,jobStatus:"pending",approvalPresent:false,previousProofDigest:prior.proof_digest,previousVoucherDigest:prior.voucher_digest,jobId:t.jobId});
    const prior=await readCurrent();assert.equal(prior.generation,2);
    const pkg3=await makeNext(1640,"5"),obs3=observationFor(prior,1640);
    const commonAppend={client:lc,env,owner:owner.address};
    for(const patch of [{confirmedTimestamp:1620},{noncePending:1},{noExecution:false},{confirmedSettled:true},{previousProofDigest:hash("different")}]){
     assert.equal(verifyVersionedAuthorization({prior,pkg:pkg3,owner:owner.address,observation:{...obs3,...patch},now:1640}).status,"versioned_authorization_review_blocked");
    }
    const v3=await appendVersionedAuthorizationFixture({...commonAppend,pkg:pkg3,observation:obs3,now:1640,expectedGeneration:2});
    assert.equal(v3.generation,3);assert.equal(v3.broadcast,false);
    await assert.rejects(()=>appendVersionedAuthorizationFixture({...commonAppend,pkg:pkg3,observation:obs3,now:1640,expectedGeneration:2}),/review blocked/);
    const prior3=await readCurrent();assert.equal(prior3.proof_digest,v3.proofDigest);
    const signVoucher=async pkg=>{const typed=routerTypedData({routerAddress:d.router,job:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch:pkg.epoch,deadline:pkg.deadline});return verifier.signTypedData(typed.domain,typed.types,typed.message);};
    const handoff={client:lc,jobId:t.jobId,owner:owner.address,keyDigest,publicKey,env:{...env,STANDARD_PRIVY_HANDOFF_ROLE:"verifier"}};
    const v3packet=await storeVersionedVoucherFixture({...handoff,generation:3,now:1642,verifierSignature:await signVoucher(pkg3)});
    assert.equal(v3packet.status,"versioned_voucher_fixture_stored");
    const {rows:[voucher3]}=await lc.query("SELECT * FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=$1 AND generation=3",[t.jobId]);
    const check4={prior:prior3,voucher:voucher3,keyDigest,head:{number:200,timestamp:1960,hash:hash("g4-head")},confirmed:{number:189,timestamp:1955,hash:hash("g4-confirmed")}};
    assert.equal(validateGeneration4Prior(check4).nextGeneration,4);
    for(const patch of [{prior:{...prior3,generation:2}},{prior:{...prior3,generation:4}},{voucher:{...voucher3,proof_digest:hash("wrong")}},
     {keyDigest:hash("wrong-key")},{confirmed:{...check4.confirmed,timestamp:Number(prior3.deadline)}},{confirmed:{...check4.confirmed,number:190}}]){
      assert.throws(()=>validateGeneration4Prior({...check4,...patch}),/Versioned scope not ready/);
    }
    const pkg4=await makeNext(1960,"6"),obs4=observationFor(prior3,1960);
    const v4=await appendVersionedAuthorizationFixture({...commonAppend,pkg:pkg4,observation:obs4,now:1960,expectedGeneration:3});
    assert.equal(v4.generation,4);assert.equal((await readCurrent()).generation,4);
    const history=(await lc.query("SELECT generation,proof_digest FROM nevo_robinhood.protocol_fee_authorization_history WHERE job_id=$1 ORDER BY generation",[t.jobId])).rows;
    assert.deepEqual(history.map(x=>x.generation),[2,3,4]);
    assert.equal(history[0].proof_digest,prior.proof_digest);
    assert.equal((await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_generation_vouchers WHERE job_id=$1",[t.jobId])).rows[0].n,1);
    await lc.query("SAVEPOINT stale_dispatch");
    await assert.rejects(()=>lc.query("INSERT INTO nevo_robinhood.protocol_fee_generation_attempts(job_id,generation,proof_digest,voucher_digest,envelope_digest,gas_wallet,nonce,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,2,$2,$3,$4,$5,0,1000000000000,20000000000,1323)",[t.jobId,prior.proof_digest,prior.voucher_digest,hash("stale-dispatch"),binding.gasWallet.toLowerCase()]),/superseded; dispatch fenced/);
    await lc.query("ROLLBACK TO SAVEPOINT stale_dispatch");
    await lc.query("SAVEPOINT immutable_version");
    await assert.rejects(()=>lc.query("DELETE FROM nevo_robinhood.protocol_fee_authorization_versions WHERE job_id=$1",[t.jobId]),/history immutable/);
    await lc.query("ROLLBACK TO SAVEPOINT immutable_version");
    assert.equal((await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_generation_attempts WHERE job_id=$1",[t.jobId])).rows[0].n,0);
    // Reproduce the actual generation-4 incident: the owner authorization
    // is durable but no voucher/attempt was written. A successor must still
    // be explicitly authorized and can only follow confirmed expiry.
    const expired4=await readCurrent();
    const {rows:[voucherCount4]}=await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=$1 AND generation=4",[t.jobId]);
    const check5={prior:expired4,voucherCount:voucherCount4.n,head:{number:200,timestamp:2280,hash:hash("g5-head")},confirmed:{number:189,timestamp:2275,hash:hash("g5-confirmed")}};
    assert.equal(validateExpiredGeneration4NoVoucher(check5).nextGeneration,5);
    for(const patch of [{voucherCount:1},{voucherCount:undefined},{prior:{...expired4,generation:3}},{confirmed:{...check5.confirmed,timestamp:Number(expired4.deadline)}},{confirmed:{...check5.confirmed,number:190}}]){
     assert.throws(()=>validateExpiredGeneration4NoVoucher({...check5,...patch}),/Versioned scope not ready/);
    }
    await lc.query("SAVEPOINT expired_without_voucher");
    const candidate5=await makeNext(2280,"6"),candidateObs5=observationFor(expired4,2280);
    const next5=await appendVersionedAuthorizationFixture({...commonAppend,pkg:candidate5,observation:candidateObs5,now:2280,expectedGeneration:4});
    assert.equal(next5.generation,5);assert.equal(next5.broadcast,false);
    const sig5=await signVoucher(candidate5);
    await assert.rejects(()=>storeVersionedVoucherFixture({...handoff,generation:4,now:2282,verifierSignature:sig5}),/fixture blocked/);
    assert.equal((await storeVersionedVoucherFixture({...handoff,generation:5,now:2282,verifierSignature:sig5})).status,"versioned_voucher_fixture_stored");
    const identity5=verifyFeeWalletReview({...candidate5.ownerReview,now:2283});
    const attempt5={client:lc,jobId:t.jobId,owner:owner.address,generation:5,now:2283,keyDigest,privateKey,env:{...env,STANDARD_PRIVY_HANDOFF_ROLE:"payment"},quote:{gasLimit:"100000",maxFeePerGas:"10000000",maxPriorityFeePerGas:"1000000"},observation:{...envelopeObservation,fixture:true,now:2283,epoch:"6",policyExpiresAt:3000,feeWalletReviewDigest:identity5.reviewDigest}};
    await assert.rejects(()=>recordVersionedAttemptFixture({...attempt5,generation:4}),/fixture blocked/);
    const claim5=await recordVersionedAttemptFixture(attempt5);
    assert.equal(claim5.status,"versioned_attempt_fixture_recorded");assert.equal(claim5.broadcast,false);
    await assert.rejects(()=>recordVersionedAttemptFixture(attempt5),/fixture blocked/);
    const pending5=await readVersionedReceiptFixture({client:lc,jobId:t.jobId,owner:owner.address,env,provider:{}});
    assert.equal(pending5.observed.status,"hash_unresolved");
    assert.equal(pending5.attempt.generation,5);
    assert.equal((await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_versioned_hashes WHERE job_id=$1",[t.jobId])).rows[0].n,0);
    assert.equal((await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1",[t.jobId])).rows[0].n,0);
    await lc.query("ROLLBACK TO SAVEPOINT expired_without_voucher");
    assert.equal((await readCurrent()).generation,4);
    const sig4=await signVoucher(pkg4);
    await assert.rejects(()=>storeVersionedVoucherFixture({...handoff,generation:3,now:1962,verifierSignature:sig4}),/fixture blocked/);
    assert.equal((await storeVersionedVoucherFixture({...handoff,generation:4,now:1962,verifierSignature:sig4})).status,"versioned_voucher_fixture_stored");
    const identity4=verifyFeeWalletReview({...pkg4.ownerReview,now:1963});
    const attemptArgs={client:lc,jobId:t.jobId,owner:owner.address,generation:4,now:1963,keyDigest,privateKey,env:{...env,STANDARD_PRIVY_HANDOFF_ROLE:"payment"},quote:{gasLimit:"100000",maxFeePerGas:"10000000",maxPriorityFeePerGas:"1000000"},observation:{...envelopeObservation,fixture:true,now:1963,epoch:"6",feeWalletReviewDigest:identity4.reviewDigest}};
    // The original fixture budget's policy must still cover the new deadline.
    attemptArgs.observation.policyExpiresAt=2500;
    await assert.rejects(()=>recordVersionedAttemptFixture({...attemptArgs,generation:3}),/fixture blocked/);
    const claimed=await recordVersionedAttemptFixture(attemptArgs);assert.equal(claimed.status,"versioned_attempt_fixture_recorded");assert.equal(claimed.broadcast,false);
    await assert.rejects(()=>recordVersionedAttemptFixture(attemptArgs),/fixture blocked/);
    const prior4=await readCurrent(),pkg5=await makeNext(2280,"6"),obs5=observationFor(prior4,2280);
    await assert.rejects(()=>appendVersionedAuthorizationFixture({...commonAppend,pkg:pkg5,observation:obs5,now:2280,expectedGeneration:4}),/review blocked/);
    assert.deepEqual((await lc.query("SELECT generation FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=$1 ORDER BY generation",[t.jobId])).rows.map(x=>x.generation),[3,4]);
    assert.equal((await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_versioned_attempts WHERE job_id=$1",[t.jobId])).rows[0].n,1);
    // Receipt/accounting regressions use synthetic outcomes in the disposable
    // database. They are not evidence of any live transaction.
    const rr={client:lc,jobId:t.jobId,owner:owner.address,env,provider:{}};
    const noHash=await readVersionedReceiptFixture(rr);
    assert.equal(noHash.observed.status,"hash_unresolved");
    assert.equal((await reconcileVersionedReceiptFixture(rr)).status,"hash_unresolved");
    const a4=noHash.attempt,tx4=hash("versioned-fixture-hash"),block4=hash("versioned-fixture-block");
    const add4=(gen,digest)=>lc.query("INSERT INTO nevo_robinhood.protocol_fee_versioned_hashes(job_id,generation,tx_hash,envelope_digest) VALUES($1,$2,$3,$4)",[t.jobId,gen,tx4,digest]);
    await lc.query("SAVEPOINT bad_hash");
    await assert.rejects(()=>add4(3,a4.envelope_digest),/attempt mismatch/);
    await lc.query("ROLLBACK TO SAVEPOINT bad_hash");
    await lc.query("SAVEPOINT bad_envelope");
    await assert.rejects(()=>add4(4,hash("wrong-envelope")),/envelope mismatch/);
    await lc.query("ROLLBACK TO SAVEPOINT bad_envelope");
    await add4(4,a4.envelope_digest);
    assert.equal((await reconcileVersionedReceiptFixture({...rr,provider:{getNetwork:async()=>({chainId:4663n}),getTransaction:async()=>null}})).status,"receipt_unresolved");
    // Reuse real accounting primitive and triggers, with explicit fixture
    // receipt objects; exercise rollback, reverted outcome, and idempotence.
    await lc.query("DROP TABLE nevo_robinhood.protocol_fee_receipt_links");
    await lc.query("CREATE TABLE nevo_robinhood.revenue_receipts(chain_id integer,tx_hash text,event_index integer,source text,treasury_address text,amount_wei numeric,block_number bigint,PRIMARY KEY(chain_id,tx_hash,event_index))");
    await lc.query(sql("protocol-fee-ledger.sql"));
    await lc.query(sql("protocol-fee-accounting.sql"));
    const guard=sql("protocol-fee-execution-journal.sql").match(/CREATE OR REPLACE FUNCTION nevo_robinhood\.guard_protocol_fee_job\(\)[\s\S]*?END; \$guard\$;/)?.[0];
    assert.ok(guard);await lc.query(guard);
    const observed4={generation:4,status:"protocol_fee_receipt_observed",receiptVerified:true,paymentAuthorized:false,broadcast:false,retryAllowed:false,jobId:t.jobId,proofDigest:a4.proof_digest,txHash:tx4,blockNumber:250,blockHash:block4,actualNetworkFeeWei:"1000000",chainId:4663,source:"platform_fee",amountWei:t.feeWei,rewardWei:t.rewardWei,treasuryAddress:d.treasury,feePayerAddress:a4.gas_wallet,eventIndex:0};
    const persist=(observed,job=noHash.job)=>persistReviewedFeeOutcome(lc,{observed,job,reservation:noHash.reservation,attempt:a4,generation:4});
    await lc.query("SAVEPOINT rejected_fee");
    await assert.rejects(()=>persist({...observed4,amountWei:"1"}),/Fee receipt mismatch/);
    await lc.query("ROLLBACK TO SAVEPOINT rejected_fee");
    await lc.query("SAVEPOINT reverted_version");
    const reverted=await persist({...observed4,status:"fee_receipt_reverted"});
    assert.equal(reverted.jobCompleted,false);assert.equal(reverted.feeWei,"0");
    assert.equal((await lc.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId])).rows[0].status,"pending");
    assert.equal((await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.revenue_receipts WHERE tx_hash=$1",[tx4])).rows[0].n,0);
    await lc.query("ROLLBACK TO SAVEPOINT reverted_version");
    const paid=await persist(observed4);assert.equal(paid.accountingUpdated,true);
    const repeated=await persist(observed4,{...noHash.job,status:"completed"});assert.equal(repeated.status,"fee_accounting_already_recorded");
    assert.equal((await lc.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId])).rows[0].status,"completed");
    assert.equal((await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1",[t.jobId])).rows[0].n,1);
    assert.equal((await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.revenue_receipts WHERE tx_hash=$1",[tx4])).rows[0].n,1);
    assert.equal((await lc.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_receipt_links WHERE job_id=$1",[t.jobId])).rows[0].n,1);
    // Exercise the real read-model SQL against actual ledger rows in the
    // disposable transaction. RPC and vault are intentionally synthetic.
    const publicRows=(await lc.query("SELECT j.id,j.status,"+JOB_PAYMENT_COLUMNS+" FROM nevo_robinhood.jobs j LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id LEFT JOIN nevo_robinhood.local_settlement_attempts la ON la.job_id=j.id "+JOB_PAYMENT_JOIN+" WHERE j.id=$1",[t.jobId])).rows;
    assert.equal(publicRows.length,1);
    assert.equal(publicRows[0].payment_status,"confirmed");
    assert.equal(publicRows[0].payment_tx_hash,tx4);
    const ownerRows=(await lc.query("SELECT j.id,j.status,"+OWNER_JOB_PAYMENT_COLUMNS+" FROM nevo_robinhood.jobs j LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id LEFT JOIN nevo_robinhood.local_settlement_attempts la ON la.job_id=j.id LEFT JOIN nevo_robinhood.router_intents ri ON ri.job_id=j.id "+JOB_PAYMENT_JOIN+" WHERE j.id=$1",[t.jobId])).rows;
    assert.deepEqual(ownerRows,publicRows);

    const statusHead={number:300,timestamp:2300,hash:hash("status-head")};
    const readClient={query:(q,params)=>{
     if(q==="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"||q==="ROLLBACK"||q.startsWith("SET LOCAL "))return Promise.resolve({rows:[]});
     assert.match(q,/^SELECT /);return lc.query(q,params);
    },release(){}};
    const statusAbi=new Interface(["function settled(bytes32) view returns(bool)"]);
    const statusProvider={getNetwork:async()=>({chainId:4663n}),getBlock:async n=>n===250?{number:250,hash:block4}:statusHead,call:async()=>statusAbi.encodeFunctionResult("settled",[true])};
    const status=await readFeeRecoveryStatus({pool:{connect:async()=>readClient},provider:statusProvider,vault:{agents:async()=>({owner:owner.address})},sessionOwner:owner.address,jobId:t.jobId,env:{}});
    assert.equal(status.state,"payment_confirmed");assert.equal(status.paymentConfirmed,true);assert.equal(status.receipt.txHash,tx4);assert.equal(status.receipt.rewardWei,t.rewardWei);assert.equal(status.receipt.feeWei,t.feeWei);assert.equal(status.authorizationAvailable,false);
   }finally{await lc.query("ROLLBACK");lc.release();}
   const take={...common,now:1323,env:{...env,STANDARD_PRIVY_HANDOFF_ROLE:"payment"},privateKey,quote:{gasLimit:"100000",maxFeePerGas:"10000000",maxPriorityFeePerGas:"1000000"},observation:{...envelopeObservation,now:1323}};
   const paymentRace=await Promise.all([consumeGenerationReviewVoucher(take),consumeGenerationReviewVoucher(take)]);
   assert.equal(paymentRace.filter(r=>r.status==="generation_review_attempt_recorded").length,1,JSON.stringify(paymentRace));
   assert.equal(paymentRace.filter(r=>r.status==="generation_attempt_requires_reconciliation").length,1);
   const reconciliation=await reconcileGenerationAccountingReview({pool,env,jobId:t.jobId,owner:owner.address,provider:{}});
   assert.equal(reconciliation.status,"hash_unresolved");
   assert.equal(reconciliation.retryAllowed,false);
   assert.equal(reconciliation.accountingUpdated,false);
   for(const table of ["protocol_fee_successor_proposals","protocol_fee_generation_cutovers","protocol_fee_generation_authorizations","protocol_fee_generation_vouchers","protocol_fee_generation_attempts"]){
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood."+table+" WHERE job_id=$1",[t.jobId])).rows[0].n,1);
   }
   for(const table of ["protocol_fee_attempts","protocol_fee_generation_hashes","protocol_fee_generation_outcomes","confirmed_job_payments"]){
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood."+table+" WHERE job_id=$1",[t.jobId])).rows[0].n,0);
   }
   assert.deepEqual((await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[t.jobId])).rows,before);
   assert.equal((await pool.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId])).rows[0].status,"pending");

   // Install the actual bundled schema in the disposable DB as a single
   // transaction and verify the schema-only freeze, without changing rows.
   const plan=await installGenerationSchemaOnly();
   assert.equal(plan.status,"generation_schema_plan");assert.equal(plan.tables.length,7);
   const installArgs={pool,env,mode:"fixture"};
   const installed=await installGenerationSchemaOnly(installArgs);
   assert.equal(installed.status,"generation_schema_installed_frozen",JSON.stringify(installed));
   assert.equal(installed.tableCount,7);assert.equal(installed.executionReady,false);
   await assert.rejects(()=>pool.query("INSERT INTO nevo_robinhood.protocol_fee_generation_hashes(job_id,tx_hash,envelope_digest) VALUES($1,$2,$3)",[t.jobId,hash("frozen-hash"),hash("frozen-envelope")]),/activation is disabled/);
   assert.deepEqual((await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[t.jobId])).rows,before);
   assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1",[t.jobId])).rows[0].n,0);
   assert.equal((await installGenerationSchemaOnly(installArgs)).status,"generation_schema_installed_frozen");
   assert.equal((await installGenerationSchemaOnly({...installArgs,mode:"production_schema_only"})).status,"generation_schema_install_blocked");
   // Replace the earlier one-column conflict fixture with the real fee ledger.
   // The pre-existing synthetic conflict is no longer needed; no live data.
   await pool.query("DROP TABLE nevo_robinhood.protocol_fee_receipt_links");
   await pool.query("CREATE TABLE nevo_robinhood.revenue_receipts(chain_id integer,tx_hash text,event_index integer,source text,treasury_address text,amount_wei numeric,block_number bigint,PRIMARY KEY(chain_id,tx_hash,event_index))");
   await pool.query(sql("protocol-fee-ledger.sql"));
   const {rows:[r]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[priorFixtureJob.jobId]);
   // Use the earlier synthetic confirmed outcome with matching journal fields.
   const {rows:[priorOutcome]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_outcomes WHERE job_id=$1",[priorFixtureJob.jobId]);
   // New accounting must be atomic for a fresh outcome. The old synthetic
   // shadow outcome must not be silently accepted as a completed payment.
   const c=await pool.connect();
   try{
    await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
    await assert.rejects(()=>persistReviewedFeeOutcome(c,{generation:2,job:{id:priorFixtureJob.jobId,status:"pending"},reservation:{...r,proof_digest:claim.proof_digest,voucher_digest:claim.voucher_digest},attempt:claim,observed:{generation:2,status:"protocol_fee_receipt_observed",receiptVerified:true,paymentAuthorized:false,broadcast:false,retryAllowed:false,jobId:priorFixtureJob.jobId,proofDigest:claim.proof_digest,txHash,blockNumber:200,blockHash,actualNetworkFeeWei:String(priorOutcome.actual_network_fee_wei),chainId:4663,source:"platform_fee",amountWei:String(r.fee_wei),rewardWei:String(r.reward_wei),treasuryAddress:d.treasury,feePayerAddress:priorFixtureJob.gasWallet,eventIndex:0}}),/Fee ledger mismatch/);
    await c.query("ROLLBACK");
   }finally{c.release();}
   // Test-only unfreeze of hashes/outcomes for the real signed fixture.
   // Production release code never removes this fence.
   for(const table of ["protocol_fee_generation_hashes","protocol_fee_generation_outcomes"])await pool.query("DROP TRIGGER a00_generation_schema_only ON nevo_robinhood."+table);
   const {rows:[a]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_attempts WHERE job_id=$1",[t.jobId]);
   const hash2=hash("second-synthetic-confirmed-receipt"),block2=hash("second-synthetic-block");
   await pool.query("INSERT INTO nevo_robinhood.protocol_fee_generation_hashes(job_id,tx_hash,envelope_digest) VALUES($1,$2,$3)",[t.jobId,hash2,a.envelope_digest]);
   const reservation={...before[0],proof_digest:a.proof_digest,voucher_digest:a.voucher_digest};
   const observed={generation:2,status:"protocol_fee_receipt_observed",receiptVerified:true,paymentAuthorized:false,broadcast:false,retryAllowed:false,jobId:t.jobId,proofDigest:a.proof_digest,txHash:hash2,blockNumber:201,blockHash:block2,actualNetworkFeeWei:"1000000",chainId:4663,source:"platform_fee",amountWei:t.feeWei,rewardWei:t.rewardWei,treasuryAddress:d.treasury,feePayerAddress:a.gas_wallet,eventIndex:0};
   const settle=async()=>{const db=await pool.connect();try{await db.query("BEGIN");await db.query("SELECT pg_advisory_xact_lock(4663,8135)");const {rows:[job]}=await db.query("SELECT id,status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[t.jobId]);const result=await persistReviewedFeeOutcome(db,{generation:2,observed,reservation,attempt:a,job});await db.query("COMMIT");return result;}catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}};
   const accounted=await Promise.all([settle(),settle()]);
   assert.equal(accounted.filter(x=>x.accountingUpdated===true).length,1);
   assert.equal(accounted.filter(x=>x.status==="fee_accounting_already_recorded").length,1);
   assert.equal((await pool.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId])).rows[0].status,"completed");
   assert.equal((await pool.query("SELECT tx_hash FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1",[t.jobId])).rows[0].tx_hash,hash2);
   assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.revenue_receipts WHERE tx_hash=$1",[hash2])).rows[0].n,1);
   assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_receipt_links WHERE job_id=$1",[t.jobId])).rows[0].n,1);
   assert.deepEqual((await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[t.jobId])).rows,before);

  }

 }finally{await pool.end();}
});

test("payment worker schema release requires explicit frozen migration gates and correct chain",async()=>{
 let rpc=0,db=0;
 const pool={connect:async()=>{db++;throw Error("unexpected DB access")}};
 const provider={getNetwork:async()=>{rpc++;return {chainId:1n}}};
 const env={VERION_GENERATION_SCHEMA_INSTALL_ENABLED:"true",VERION_GENERATION_SCHEMA_RELEASE:"schema-only-v1",RAILWAY_SERVICE_NAME:"nevocops-payment-worker",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false"};
 for(const patch of [{VERION_GENERATION_SCHEMA_INSTALL_ENABLED:"false"},{VERION_GENERATION_SCHEMA_RELEASE:"wrong"},{RAILWAY_SERVICE_NAME:"nevocops-job-worker"},{SETTLEMENT_PAUSED:"false"},{PAYMENT_EXECUTION_ENABLED:"true"},{VERION_GENERATION_EXECUTION_ENABLED:"true"}]){
  const r=await runGenerationSchemaRelease({pool,provider,env:{...env,...patch}});
  assert.equal(r.paymentAuthorized,false);assert.equal(r.broadcast,false);
  assert.ok(["generation_schema_release_disabled","generation_schema_install_blocked"].includes(r.status));
 }
 assert.equal(rpc,0);assert.equal(db,0);
 const r=await runGenerationSchemaRelease({pool,provider,env});
 assert.equal(r.status,"generation_schema_install_blocked");assert.equal(rpc,1);assert.equal(db,0);
});

test("production activation is disabled without explicit paused release scope",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};
 const result=await runGenerationSchemaActivation({pool:{connect:fail},provider:{getNetwork:fail},env:{}});
 assert.equal(result.status,"generation_schema_activation_disabled");assert.equal(result.broadcast,false);assert.equal(calls,0);
});

test("pre-consent reference uses production archive numbers and refuses missing evidence or excess gas",async()=>{
 const incident={status:"incident_historical_estimates_observed",historicalReader:"archive",historicalAuthorizationVerified:true,historicalVoucherValid:true,historicalRouteSimulationPassed:true,nativeEstimateStatus:"observed",nodeEstimateStatus:"base_fee_mismatch",historicalNativeGas:"305944",historicalNodeGas:"305944",historicalParentGas:"0",historicalBaseFeeWei:"20308000",historicalNodeBaseFeeWei:"20370000"};
 const input={incident,head:{baseFeePerGas:20308000n},feeData:{maxFeePerGas:40000000n,maxPriorityFeePerGas:1000000n},balanceWei:16438985372000n,maxGasWei:10000000000000n,maxTotalWei:20020000000000n,rewardWei:10000000000000n,feeWei:20000000000n};
 const r=planHistoricalReferenceBudget(input);assert.equal(r.status,"reference_budget_covered");assert.equal(r.referenceGasLimit,"367133");assert.equal(r.exactSettlementQuote,false);assert.equal(r.authorizationAvailable,false);
 assert.equal(planHistoricalReferenceBudget({...input,feeData:{...input.feeData,maxPriorityFeePerGas:2000000n}}).status,"reference_budget_blocked");
 assert.throws(()=>planHistoricalReferenceBudget({...input,incident:{...incident,historicalVoucherValid:false}}));
 assert.throws(()=>planHistoricalReferenceBudget({...input,incident:{...incident,historicalNodeBaseFeeWei:"100000000"}}));
 assert.equal((await observeVersionedPreflight()).status,"versioned_preflight_disabled");
});

test("versioned schema release disabled without exact frozen release and role; never touches database or RPC",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected access");};
 const pool={connect:fail},provider={getNetwork:fail};
 for(const env of [{},{VERION_VERSIONED_SCHEMA_INSTALL_ENABLED:"true"},{VERION_VERSIONED_SCHEMA_INSTALL_ENABLED:"true",VERION_VERSIONED_SCHEMA_RELEASE:"versioned-frozen-schema-v1",VERION_GENERATION_WORKER_ENABLED:"true"},{VERION_VERSIONED_SCHEMA_INSTALL_ENABLED:"true",VERION_VERSIONED_SCHEMA_RELEASE:"versioned-frozen-schema-v1",VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED:"true"},{NODE_ENV:"test",VERION_VERSIONED_SCHEMA_INSTALL_ENABLED:"true"}]){
  assert.equal(versionedSchemaReleaseConfigured({pool,env}),false);
  const result=await runFrozenVersionedSchemaRelease({pool,provider,env});assert.equal(result.status,"versioned_schema_release_disabled");assert.equal(result.broadcast,false);assert.equal(result.recoveryAuthorized,false);
 }
 assert.equal(calls,0);
});

test("versioned execution release cannot be inferred from readiness, migration, or worker flag",async()=>{
 let touched=0;const pool={connect(){touched++;throw Error("must not touch");}};
 for(const env of [{},{VERION_VERSIONED_WORKER_ENABLED:"true"},{VERION_VERSIONED_WORKER_ENABLED:"true",VERION_VERSIONED_EXECUTION_RELEASE:"versioned-exact-job-v1",VERION_GENERATION_WORKER_ENABLED:"true"},{NODE_ENV:"test",VERION_VERSIONED_WORKER_ENABLED:"true"}]){
  assert.equal(versionedWorkerGate({pool,env,role:"payment"}),false);
  const r=await runGenerationWorkerTick({pool,env,role:"payment",versioned:true});assert.equal(r.status,"generation_worker_disabled");assert.equal(r.broadcast,false);
 }
 assert.equal(touched,0);
 const names=["protocol_fee_authorization_versions","protocol_fee_versioned_vouchers","protocol_fee_versioned_attempts","protocol_fee_versioned_hashes","protocol_fee_versioned_outcomes"];
 const client={query:async()=>({rows:names.map(name=>({name,frozen:true,scoped:false}))})};
 assert.equal(await versionedSchemaActive(client),false);
 assert.throws(()=>versionedJournalNames(2));assert.equal(versionedJournalNames(3).attempt,"protocol_fee_versioned_attempts");
 assert.throws(()=>validateVersionedWorkerAuthorization({}));
});

test("versioned browser rejects stale/malformed input and remains unavailable without explicit release",async()=>{
 let touched=0;const pool={connect(){touched++;throw Error("unexpected access");}};
 const r=await inspectVersionedBrowserIntake({pool,env:{VERION_VERSIONED_AUTHORIZATION_ENABLED:"true"},mode:"submit"});assert.equal(r.status,"fee_recovery_authorization_blocked");assert.equal(touched,0);
 assert.equal(versionedBrowserConfigured({VERION_VERSIONED_AUTHORIZATION_ENABLED:"true"}),false);
 const valid={generation:3,deadline:2000,proofDigest:"0x"+"11".repeat(32),voucherDigest:"0x"+"22".repeat(32),identitySignature:"0x"+"33".repeat(65),consentSignature:"0x"+"44".repeat(65),releaseSignature:"0x"+"55".repeat(65)};
 assert.equal(versionedSignatureInput(valid).generation,3);
 assert.throws(()=>versionedSignatureInput({...valid,generation:2}));
 assert.throws(()=>versionedSignatureInput({...valid,feeWei:"1"}));
});

test("schema activation defaults to disabled without accessing provider or database",async()=>{const r=await runVersionedSchemaActivation({pool:{connect(){throw Error("unexpected DB");}},env:{}});assert.equal(r.status,"versioned_schema_activation_disabled");assert.equal(r.broadcast,false);});

import {generation4DiagnosticRole,runGeneration4Diagnostic} from "./protocol-fee-generation4-diagnostic.mjs";
test("generation 4 diagnostic entrypoint is explicit, role-scoped and refuses all mutation gates",async()=>{
 const off=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","VERION_GENERATION_WORKER_ENABLED","VERION_VERSIONED_WORKER_ENABLED","VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED","VERION_VERSIONED_AUTHORIZATION_ENABLED","VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED","VERION_VERSIONED_SCHEMA_INSTALL_ENABLED","VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED"];
 const base={...Object.fromEntries(off.map(k=>[k,"false"])),VERION_GENERATION4_READINESS_ENABLED:"true",VERION_VERSIONED_READINESS_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",RAILWAY_SERVICE_NAME:"nevocops-payment-worker",STANDARD_PRIVY_HANDOFF_ROLE:"payment"};
 assert.equal(generation4DiagnosticRole(base),"payment");
 assert.equal(generation4DiagnosticRole({...base,VERION_GENERATION4_READINESS_ENABLED:"false",VERION_GENERATION4_INCIDENT_REVIEW_ENABLED:"true"}),"payment");
 assert.equal(generation4DiagnosticRole({...base,VERION_GENERATION4_INCIDENT_REVIEW_ENABLED:"true"}),null);
 assert.equal(generation4DiagnosticRole({...base,RAILWAY_SERVICE_NAME:"nevocops-job-worker",STANDARD_PRIVY_HANDOFF_ROLE:"verifier"}),"verifier");
 for(const key of off){
  assert.equal(generation4DiagnosticRole({...base,[key]:"true"}),null);
  assert.equal(generation4DiagnosticRole({...base,[key]:undefined}),null);
 }
 for(const patch of [{SETTLEMENT_PAUSED:"false"},{STANDARD_PRIVY_CREDENTIAL_SCOPE:"runtime"},{RAILWAY_SERVICE_NAME:"nevocops-engine"},{STANDARD_PRIVY_HANDOFF_ROLE:"verifier"},{VERION_GENERATION4_READINESS_ENABLED:"false"}]){
  assert.equal(generation4DiagnosticRole({...base,...patch}),null);
 }
 const closed=await runGeneration4Diagnostic({});
 assert.equal(closed.status,"generation4_diagnostic_disabled");
 assert.equal(closed.paymentAuthorized,false);assert.equal(closed.broadcast,false);
});

import {generation4StandbyRole} from "./protocol-fee-generation4-standby.mjs";
test("generation 4 operational entrypoint is exact-generation and keeps all ordinary settlement and migrations disabled",()=>{
 const off=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","VERION_VERSIONED_AUTHORIZATION_ENABLED","VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED","VERION_VERSIONED_SCHEMA_INSTALL_ENABLED","VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED"];
 const env={...Object.fromEntries(off.map(k=>[k,"false"])),VERION_GENERATION4_OPERATING_RELEASE:"exact-generation4-v1",VERION_EXPECTED_GENERATION:"4",SETTLEMENT_PAUSED:"true",RAILWAY_SERVICE_NAME:"nevocops-payment-worker",STANDARD_PRIVY_HANDOFF_ROLE:"payment"};
 assert.equal(generation4StandbyRole(env),"payment");
 assert.equal(generation4StandbyRole({...env,RAILWAY_SERVICE_NAME:"nevocops-job-worker",STANDARD_PRIVY_HANDOFF_ROLE:"verifier"}),"verifier");
 for(const k of off)assert.equal(generation4StandbyRole({...env,[k]:"true"}),null);
 for(const patch of [{VERION_EXPECTED_GENERATION:"3"},{VERION_EXPECTED_GENERATION:"5"},{VERION_GENERATION4_READINESS_ENABLED:"true"},{VERION_VERSIONED_READINESS_ENABLED:"true"},{SETTLEMENT_PAUSED:"false"},{RAILWAY_SERVICE_NAME:"nevocops-engine"}])assert.equal(generation4StandbyRole({...env,...patch}),null);
});

import {tryVerifierJournalLock} from "./protocol-fee-generation-worker.mjs";
test("busy authorization journal is observation-only, malformed lock result and database errors fail closed",async()=>{
 const sql=[];
 const client=acquired=>({query:async q=>{sql.push(q);return {rows:[{acquired}]};}});
 assert.equal(await tryVerifierJournalLock(client(false)),false);
 assert.equal(await tryVerifierJournalLock(client(true)),true);
 assert.deepEqual(sql,["SELECT pg_try_advisory_xact_lock(4663,8135) AS acquired","SELECT pg_try_advisory_xact_lock(4663,8135) AS acquired"]);
 await assert.rejects(()=>tryVerifierJournalLock(client("false")));
 await assert.rejects(()=>tryVerifierJournalLock({query:async()=>({rows:[]})}));
 await assert.rejects(()=>tryVerifierJournalLock({query:async()=>{throw Error("database unavailable");}}));
});

test("disposable PostgreSQL: owner intake lock contention never halts the verifier or claims a voucher",{skip:!process.env.VERION_COORDINATION_TEST_DATABASE_URL},async()=>{
 const url=process.env.VERION_COORDINATION_TEST_DATABASE_URL,u=new URL(url);
 assert.ok(["localhost","127.0.0.1"].includes(u.hostname));assert.equal(u.pathname,"/verion_coordination_test");
 const pool=new pg.Pool({connectionString:url,max:2});
 let owner,verifier;
 try{
  owner=await pool.connect();verifier=await pool.connect();
  await owner.query("BEGIN");await owner.query("SELECT pg_advisory_xact_lock(4663,8135)");
  await verifier.query("BEGIN");await verifier.query("SET LOCAL statement_timeout='1s'");
  assert.equal(await tryVerifierJournalLock(verifier),false);
  await verifier.query("ROLLBACK");
  await owner.query("COMMIT");
  await verifier.query("BEGIN");
  assert.equal(await tryVerifierJournalLock(verifier),true);
  await verifier.query("ROLLBACK");
 }finally{
  if(owner){await owner.query("ROLLBACK").catch(()=>{});owner.release();}
  if(verifier){await verifier.query("ROLLBACK").catch(()=>{});verifier.release();}
  await pool.end();
 }
});

test("actual generation verifier tick observes busy lock without RPC, signing or writes and rolls back",async()=>{
 const url="postgresql://fixture@postgres-f-so.railway.internal/railway";
 const env={NODE_ENV:"production",VERION_GENERATION_WORKER_ENABLED:"false",VERION_VERSIONED_WORKER_ENABLED:"true",VERION_VERSIONED_EXECUTION_RELEASE:"versioned-exact-job-v1",VERION_GENERATION_EXECUTION_RELEASE:"generation2-exact-job-v1",VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED:"false",VERION_VERSIONED_SCHEMA_INSTALL_ENABLED:"false",VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED:"false",VERION_PROTOCOL_FEE_BASE_FEE_DRIFT_ENABLED:"true",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_HANDOFF_ROLE:"verifier",RAILWAY_SERVICE_NAME:"nevocops-job-worker",VERION_PROTOCOL_FEE_TEST_JOB_ID:"03cdefa7-c96b-47c7-aa89-5ec5915d4a4a",VERION_PROTOCOL_FEE_WALLET_ADDRESS:"0xb455986ce4644C7d29292CCdbfF22778e99aB321",ROBINHOOD_DATABASE_URL:url,ROUTER_VERIFIER_PRIVATE_KEY:"fixture-not-a-key",STANDARD_PRIVY_HANDOFF_PUBLIC_KEY:"fixture-not-a-key"};
 const calls=[];let released=0;
 const client={query:async q=>{calls.push(q);if(q.startsWith("SELECT pg_try_advisory_xact_lock"))return {rows:[{acquired:false}]};if(q==="BEGIN"||q==="ROLLBACK"||q.startsWith("SET LOCAL "))return {rows:[]};throw Error("Unexpected query");},release:()=>{released++;}};
 const pool={options:{connectionString:url},connect:async()=>client};
 assert.equal(versionedWorkerGate({pool,env,role:"verifier"}),true);
 const provider=new Proxy({}, {get(){throw Error("Unexpected RPC");}});
 const result=await runGenerationWorkerTick({pool,provider,role:"verifier",env,versioned:true});
 assert.equal(result.status,"generation_worker_waiting_journal_lock");
 assert.equal(result.paymentAuthorized,false);assert.equal(result.broadcast,false);assert.equal(result.retryAllowed,false);
 assert.equal(released,1);assert.equal(calls[0],"BEGIN");assert.equal(calls.at(-1),"ROLLBACK");assert.equal(calls.length,4);
});

import {generation5StandbyRole} from "./protocol-fee-generation5-standby.mjs";
test("generation 5 release is exact and excludes all diagnostics, ordinary execution and migration",()=>{
 const off=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","VERION_VERSIONED_AUTHORIZATION_ENABLED","VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED","VERION_VERSIONED_SCHEMA_INSTALL_ENABLED","VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED"];
 const env={...Object.fromEntries(off.map(k=>[k,"false"])),VERION_GENERATION5_OPERATING_RELEASE:"exact-generation5-v1",VERION_EXPECTED_GENERATION:"5",SETTLEMENT_PAUSED:"true",RAILWAY_SERVICE_NAME:"nevocops-payment-worker",STANDARD_PRIVY_HANDOFF_ROLE:"payment"};
 assert.equal(generation5StandbyRole(env),"payment");
 assert.equal(generation5StandbyRole({...env,RAILWAY_SERVICE_NAME:"nevocops-job-worker",STANDARD_PRIVY_HANDOFF_ROLE:"verifier"}),"verifier");
 for(const key of off)assert.equal(generation5StandbyRole({...env,[key]:"true"}),null);
 for(const patch of [{VERION_EXPECTED_GENERATION:"4"},{VERION_EXPECTED_GENERATION:"6"},{VERION_GENERATION5_OPERATING_RELEASE:"exact-generation4-v1"},{VERION_GENERATION4_READINESS_ENABLED:"true"},{VERION_GENERATION4_INCIDENT_REVIEW_ENABLED:"true"},{VERION_VERSIONED_READINESS_ENABLED:"true"},{SETTLEMENT_PAUSED:"false"},{RAILWAY_SERVICE_NAME:"nevocops-engine"}])assert.equal(generation5StandbyRole({...env,...patch}),null);
});

import {installMultiJobQueueFixture,reserveMultiJobFixture,advanceMultiJobFixture} from "./multi-job-queue.fixture.mjs";
test("multi-job queue fixture cannot access production or enable execution",async()=>{
 const url="postgresql://fixture@localhost/verion_coordination_test";
 const pool={options:{connectionString:url},connect(){throw Error("unexpected connection");}};
 const env={VERION_COORDINATION_TEST_ONLY:"true",NODE_ENV:"test",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",VERION_COORDINATION_TEST_DATABASE_URL:url};
 for(const patch of [{NODE_ENV:"production"},{VERION_COORDINATION_TEST_ONLY:"false"},{SETTLEMENT_PAUSED:"false"},{PAYMENT_EXECUTION_ENABLED:"true"},{SETTLEMENT_EXECUTION_ENABLED:"true"},{VERION_COORDINATION_TEST_DATABASE_URL:"postgresql://fixture@production.internal/railway"}]){
  await assert.rejects(()=>installMultiJobQueueFixture({pool,env:{...env,...patch}}),/fixture blocked/);
 }
});
test("disposable PostgreSQL: per-wallet queue survives restart, rejects duplicate claims and quarantines uncertainty",{skip:!process.env.VERION_COORDINATION_TEST_DATABASE_URL},async()=>{
 const url=process.env.VERION_COORDINATION_TEST_DATABASE_URL,u=new URL(url);
 assert.ok(["localhost","127.0.0.1"].includes(u.hostname));assert.equal(u.pathname,"/verion_coordination_test");
 const env={VERION_COORDINATION_TEST_ONLY:"true",NODE_ENV:"test",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",VERION_COORDINATION_TEST_DATABASE_URL:url};
 const pool=new pg.Pool({connectionString:url,max:6});
 const wallet=Wallet.createRandom().address,other=Wallet.createRandom().address,owner=Wallet.createRandom().address;
 const fixture=(w,nonce=4)=>{const jobId=randomUUID();return {wallet:w,owner,proofDigest:hash(jobId+"proof"),voucherDigest:hash(jobId+"voucher"),plan:{status:"job_payment_plan_review_only",paymentAuthorized:false,broadcast:false,jobId,payerAgent:"10",workerAgent:"11",rewardWei:"10000000000000",feeWei:"20000000000",maxGasWei:"10000000000000",maxTotalWei:"20020000000000",nonce,deadline:1300}};};
 const reserve=(input,p=pool,now=1000)=>reserveMultiJobFixture({pool:p,env,input,now});
 const advance=(jobId,expectedRevision,action,now,p=pool)=>advanceMultiJobFixture({pool:p,env,jobId,expectedRevision,action,now});
 try{
  assert.equal((await installMultiJobQueueFixture({pool,env})).status,"fixture_schema_ready");
  const a=fixture(wallet),b=fixture(wallet,5),c=fixture(other);
  const race=await Promise.all([reserve(a),reserve(b),reserve(c)]);
  assert.equal(race.filter(x=>x.status==="fixture_reserved").length,2);
  assert.equal(race.filter(x=>x.status==="fixture_wallet_busy").length,1);
  assert.ok(race.every(x=>!x.broadcast&&!x.paymentAuthorized));
  const winner=race[0].status==="fixture_reserved"?a:b,loser=winner===a?b:a;
  const jobId=winner.plan.jobId;
  const secondPool=new pg.Pool({connectionString:url,max:2});
  try{
   assert.equal((await reserve(winner,secondPool)).status,"fixture_already_recorded");
   await assert.rejects(()=>reserve({...winner,proofDigest:hash("tampered")},secondPool),/fixture blocked/);
   const claims=await Promise.allSettled([advance(jobId,1,"claim",1020),advance(jobId,1,"claim",1020,secondPool)]);
   assert.equal(claims.filter(x=>x.status==="fulfilled").length,1);
   assert.equal(claims.filter(x=>x.status==="rejected").length,1);
   assert.equal((await advance(jobId,2,"uncertain",1350,secondPool)).phase,"uncertain");
   assert.equal((await reserve({...loser,plan:{...loser.plan,deadline:1700}},secondPool,1400)).status,"fixture_wallet_busy");
   await assert.rejects(()=>advance(jobId,3,"claim",1351,secondPool),/fixture blocked/);
   await assert.rejects(()=>advance(jobId,3,"simulate_confirmed",1351,secondPool),/fixture blocked/);
   assert.equal((await advance(c.plan.jobId,1,"claim",1030)).phase,"claimed");
   assert.equal((await advance(c.plan.jobId,2,"simulate_confirmed",1310)).phase,"simulated_confirmed");
   assert.equal((await reserve(fixture(other,4))).status,"fixture_wallet_busy");
   assert.equal((await reserve(fixture(other,5))).status,"fixture_reserved");
   const {rows}=await pool.query("SELECT phase,revision FROM verion_multi_job_fixture.events WHERE job_id=$1 ORDER BY revision",[jobId]);
   assert.deepEqual(rows,[{phase:"reserved",revision:1},{phase:"claimed",revision:2},{phase:"uncertain",revision:3}]);
   await assert.rejects(()=>pool.query("DELETE FROM verion_multi_job_fixture.events WHERE job_id=$1",[jobId]),/Immutable fixture event/);
  }finally{await secondPool.end();}
 }finally{await pool.end();}
});
