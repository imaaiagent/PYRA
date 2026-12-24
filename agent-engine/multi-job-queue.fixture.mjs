// Disposable PostgreSQL rehearsal only. Never import this module into a
// production worker. A reservation is not permission to sign or broadcast.
import {getAddress} from "ethers";
import {isDeepStrictEqual} from "node:util";
const closed=Object.freeze({paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,collectionEnabled:false});
const deny=()=>Error("Multi-job queue fixture blocked");
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const wei=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const addr=x=>getAddress(x).toLowerCase();
function gate(pool,env){
 const url=new URL(env.VERION_COORDINATION_TEST_DATABASE_URL);
 if(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||pool?.options?.connectionString!==env.VERION_COORDINATION_TEST_DATABASE_URL||!["localhost","127.0.0.1","[::1]"].includes(url.hostname)||url.pathname!=="/verion_coordination_test")throw deny();
}
async function transaction(pool,env,fn){
 gate(pool,env);
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
  const {rows:[db]}=await c.query("SELECT current_database() AS name");
  if(db?.name!=="verion_coordination_test")throw deny();
  const result=await fn(c);await c.query("COMMIT");return result;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function installMultiJobQueueFixture({pool,env}){
 return transaction(pool,env,async c=>{
  await c.query("CREATE SCHEMA IF NOT EXISTS verion_multi_job_fixture");
  await c.query(`CREATE TABLE IF NOT EXISTS verion_multi_job_fixture.reservations(
    job_id uuid PRIMARY KEY, wallet text NOT NULL, nonce bigint NOT NULL CHECK(nonce>=0),
    terms jsonb NOT NULL, phase text NOT NULL CHECK(phase IN ('reserved','claimed','uncertain','simulated_confirmed')),
    revision integer NOT NULL CHECK(revision>=1), UNIQUE(wallet,nonce)
  )`);
  await c.query("CREATE UNIQUE INDEX IF NOT EXISTS one_active_wallet ON verion_multi_job_fixture.reservations(wallet) WHERE phase IN ('reserved','claimed','uncertain')");
  await c.query(`CREATE TABLE IF NOT EXISTS verion_multi_job_fixture.events(
    job_id uuid NOT NULL REFERENCES verion_multi_job_fixture.reservations(job_id),revision integer NOT NULL,
    phase text NOT NULL,observed_at bigint NOT NULL,PRIMARY KEY(job_id,revision)
  )`);
  await c.query("CREATE OR REPLACE FUNCTION verion_multi_job_fixture.deny_event_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Immutable fixture event'; END $$");
  await c.query("DROP TRIGGER IF EXISTS immutable_events ON verion_multi_job_fixture.events");
  await c.query("CREATE TRIGGER immutable_events BEFORE UPDATE OR DELETE ON verion_multi_job_fixture.events FOR EACH ROW EXECUTE FUNCTION verion_multi_job_fixture.deny_event_change()");
  return {...closed,status:"fixture_schema_ready"};
 });
}
function normalize(input,now){
 const {plan,wallet,owner,proofDigest,voucherDigest}=input??{};
 if(plan?.status!=="job_payment_plan_review_only"||plan.paymentAuthorized!==false||plan.broadcast!==false||
 !uuid(plan.jobId)||!wei(plan.payerAgent)||!wei(plan.workerAgent)||plan.payerAgent===plan.workerAgent||
 ![plan.rewardWei,plan.feeWei,plan.maxGasWei,plan.maxTotalWei].every(wei)||
 BigInt(plan.feeWei)!==BigInt(plan.rewardWei)/500n||BigInt(plan.rewardWei)+BigInt(plan.feeWei)+BigInt(plan.maxGasWei)!==BigInt(plan.maxTotalWei)||
 !Number.isSafeInteger(plan.nonce)||plan.nonce<0||!Number.isSafeInteger(now)||!Number.isSafeInteger(plan.deadline)||plan.deadline-now<=190||plan.deadline-now>300||
 !hash(proofDigest)||!hash(voucherDigest)||proofDigest===voucherDigest)throw deny();
 return {jobId:plan.jobId,wallet:addr(wallet),owner:addr(owner),nonce:plan.nonce,payerAgent:plan.payerAgent,workerAgent:plan.workerAgent,rewardWei:plan.rewardWei,feeWei:plan.feeWei,maxGasWei:plan.maxGasWei,maxTotalWei:plan.maxTotalWei,deadline:plan.deadline,proofDigest,voucherDigest};
}
export async function reserveMultiJobFixture({pool,env,input,now}){
 const t=normalize(input,now);
 return transaction(pool,env,async c=>{
  // Separate wallet lock namespace from the live pilot. Same wallet always
  // serializes; database uniqueness remains the final concurrency fence.
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,4663001))",[t.wallet]);
  const {rows:[old]}=await c.query("SELECT terms,phase,revision FROM verion_multi_job_fixture.reservations WHERE job_id=$1",[t.jobId]);
  if(old){
   if(!isDeepStrictEqual(old.terms,t))throw deny();
   return {...closed,status:"fixture_already_recorded",phase:old.phase,revision:old.revision};
  }
  const {rows:[busy]}=await c.query("SELECT EXISTS(SELECT 1 FROM verion_multi_job_fixture.reservations WHERE wallet=$1 AND (nonce=$2 OR phase IN ('reserved','claimed','uncertain'))) AS present",[t.wallet,t.nonce]);
  if(busy?.present!==false)return {...closed,status:"fixture_wallet_busy"};
  const r=await c.query("INSERT INTO verion_multi_job_fixture.reservations(job_id,wallet,nonce,terms,phase,revision) VALUES($1,$2,$3,$4,'reserved',1) ON CONFLICT DO NOTHING",[t.jobId,t.wallet,t.nonce,t]);
  if(r.rowCount!==1)return {...closed,status:"fixture_reservation_conflict"};
  await c.query("INSERT INTO verion_multi_job_fixture.events VALUES($1,1,'reserved',$2)",[t.jobId,now]);
  return {...closed,status:"fixture_reserved",phase:"reserved",revision:1};
 });
}
export async function advanceMultiJobFixture({pool,env,jobId,expectedRevision,action,now}){
 if(!uuid(jobId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<1||!Number.isSafeInteger(now)||!["claim","uncertain","simulate_confirmed"].includes(action))throw deny();
 return transaction(pool,env,async c=>{
  const {rows:[r]}=await c.query("SELECT * FROM verion_multi_job_fixture.reservations WHERE job_id=$1 FOR UPDATE",[jobId]);
  if(!r||r.revision!==expectedRevision)throw deny();
  const {rows:[last]}=await c.query("SELECT observed_at FROM verion_multi_job_fixture.events WHERE job_id=$1 AND revision=$2",[jobId,expectedRevision]);
  if(!last||now<Number(last.observed_at))throw deny();
  let phase;
  if(action==="claim"&&r.phase==="reserved"&&r.terms.deadline-now>35)phase="claimed";
  else if(action==="uncertain"&&["reserved","claimed"].includes(r.phase))phase="uncertain";
  else if(action==="simulate_confirmed"&&r.phase==="claimed")phase="simulated_confirmed";
  else throw deny();
  const next=expectedRevision+1;
  const updated=await c.query("UPDATE verion_multi_job_fixture.reservations SET phase=$2,revision=$3 WHERE job_id=$1 AND revision=$4",[jobId,phase,next,expectedRevision]);
  if(updated.rowCount!==1)throw deny();
  await c.query("INSERT INTO verion_multi_job_fixture.events VALUES($1,$2,$3,$4)",[jobId,next,phase,now]);
  return {...closed,status:"fixture_transition_recorded",phase,revision:next};
 });
}
