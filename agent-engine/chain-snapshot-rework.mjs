import {Contract,id,keccak256} from "ethers";
import {executeRegisteredTask,verifyRegisteredTask} from "./capability-registry.mjs";
const base={paymentAuthorized:false,broadcast:false,executionReady:false};
const conflicts=["privy_production_consents","privy_voucher_reservations","privy_voucher_handoffs","privy_execution_attempts","privy_execution_hashes","privy_execution_receipts","router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","confirmed_job_payments"];
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_CONSENT_UI_ENABLED","STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED"];
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const positive=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x);
// Re-perform the exact unpaid job, retaining its original evidence.
// This is not a settlement recovery, does not authorize any reward, and
// is forbidden once any consent/reservation/payment record exists.
export async function reworkUnpayableChainSnapshot({pool,provider,env=process.env}){
 const jobId=env.STANDARD_SNAPSHOT_REWORK_JOB_ID;
 if(env.STANDARD_SNAPSHOT_REWORK_ENABLED!=="true"||env.STANDARD_SNAPSHOT_REWORK_ACK!=="unpaid-snapshot-rework-v1"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true")||!uuid(jobId)||!positive(env.STANDARD_SNAPSHOT_REWORK_PAYER)||!positive(env.STANDARD_SNAPSHOT_REWORK_WORKER)||!positive(env.STANDARD_SNAPSHOT_REWORK_REWARD_WEI))return {...base,status:"disabled"};
 let client,phase="lock";
 try{
 client=await pool.connect();await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='30s'");
 await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[j]}=await client.query("SELECT j.id,j.status,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.task,j.result,j.created_at,j.approval_signature,e.task_type,e.result_digest,e.evidence,e.checked_at FROM nevo_robinhood.jobs j JOIN nevo_robinhood.native_job_evidence e ON e.job_id=j.id WHERE j.id=$1 FOR UPDATE OF j,e",[jobId]);
 if(!j||j.status!=="pending"||j.approval_signature!==null||j.payer_agent!==env.STANDARD_SNAPSHOT_REWORK_PAYER||j.worker_agent!==env.STANDARD_SNAPSHOT_REWORK_WORKER||j.reward_wei!==env.STANDARD_SNAPSHOT_REWORK_REWARD_WEI||j.task_type!=="chain_snapshot"||j.task?.type!=="chain_snapshot"||j.result?.digest!==j.result_digest||j.result?.paymentAuthorized!==false||j.evidence?.state!=="evidence_verified"||j.evidence?.resultDigest!==j.result_digest||j.evidence?.paymentAuthorized!==false)throw Error("scope");
 const created=new Date(j.created_at).getTime(),checked=new Date(j.checked_at).getTime(),oldTimestamp=j.result?.result?.timestamp;
 if(!Number.isFinite(created)||!Number.isFinite(checked)||!Number.isSafeInteger(oldTimestamp))throw Error("invalid time");
 if(oldTimestamp>=Math.ceil(created/1000)&&oldTimestamp<=Math.floor(checked/1000)){await client.query("COMMIT");return {...base,status:"already_in_window",jobId};}
 phase="conflict";
 // All tables are known mandatory components of the installed pilot schema.
 const {rows:[r]}=await client.query("SELECT "+conflicts.map(t=>"EXISTS(SELECT 1 FROM nevo_robinhood."+t+" WHERE job_id=$1)").join(" OR ")+" AS blocked",[jobId]);
 if(r?.blocked!==false)throw Error("prior payment or consent");
 const {rows:[match]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.open_listings l JOIN nevo_robinhood.market_bids b ON b.listing_id=l.id AND b.worker_agent=$3 AND b.ask_wei=$4 WHERE l.matched_job=$1 AND l.payer_agent=$2 AND l.status='matched' AND l.reward_wei>=$4) AS valid",[jobId,j.payer_agent,j.worker_agent,j.reward_wei]);
 if(match?.valid!==true)throw Error("missing match");
 phase="chain";
 if((await provider.getNetwork()).chainId!==4663n)throw Error("wrong chain");
 const previous=await verifyRegisteredTask(j.task,j.result,provider);
 if(previous.resultDigest!==j.result_digest)throw Error("prior evidence mismatch");
 const output=await executeRegisteredTask(j.task,provider);
 const evidence=await verifyRegisteredTask(j.task,output,provider),block=await provider.getBlock(output.result.blockNumber);
 if(output.digest===j.result_digest||output.result.timestamp<=oldTimestamp||output.result.timestamp<Math.ceil(created/1000)||block?.hash!==output.result.blockHash||keccak256(await provider.getCode(env.ROUTER_ADDRESS,block.number))!==env.ROUTER_CODE_HASH)throw Error("new snapshot unavailable");
 const router=new Contract(env.ROUTER_ADDRESS,["function settled(bytes32) view returns(bool)"],provider);
 if(await router.settled(id("VERION_JOB_V1:"+jobId),{blockTag:block.number})||(await provider.getBlock(block.number))?.hash!==block.hash)throw Error("settled or reorg");
 const {rows:[time]}=await client.query("SELECT clock_timestamp() AS checked");
 if(output.result.timestamp>Math.floor(new Date(time.checked).getTime()/1000))throw Error("snapshot ahead of database clock");
 phase="archive";
 // Append-only one-time audit record. Do not remove or rewrite old history.
 await client.query("CREATE TABLE IF NOT EXISTS nevo_robinhood.snapshot_rework_history(job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.jobs(id),old_result jsonb NOT NULL,old_evidence jsonb NOT NULL,old_digest text NOT NULL,old_checked_at timestamptz NOT NULL,new_digest text NOT NULL,reworked_at timestamptz NOT NULL DEFAULT clock_timestamp())");
 await client.query("CREATE OR REPLACE FUNCTION nevo_robinhood.guard_snapshot_rework_history() RETURNS trigger LANGUAGE plpgsql AS $guard$ BEGIN RAISE EXCEPTION 'snapshot rework history immutable'; END; $guard$; DROP TRIGGER IF EXISTS guard_snapshot_rework_history ON nevo_robinhood.snapshot_rework_history; CREATE TRIGGER guard_snapshot_rework_history BEFORE UPDATE OR DELETE ON nevo_robinhood.snapshot_rework_history FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_snapshot_rework_history()");
 const saved=await client.query("INSERT INTO nevo_robinhood.snapshot_rework_history(job_id,old_result,old_evidence,old_digest,old_checked_at,new_digest) VALUES($1,$2,$3,$4,$5,$6)",[jobId,j.result,j.evidence,j.result_digest,j.checked_at,output.digest]);
 if(saved.rowCount!==1)throw Error("archive not written");
 phase="persist";
 const job=await client.query("UPDATE nevo_robinhood.jobs SET result=$2::jsonb WHERE id=$1 AND status='pending' AND approval_signature IS NULL AND result->>'digest'=$3",[jobId,output,j.result_digest]);
 const ev=await client.query("UPDATE nevo_robinhood.native_job_evidence SET result_digest=$2,evidence=$3::jsonb,checked_at=clock_timestamp() WHERE job_id=$1 AND result_digest=$4",[jobId,output.digest,evidence,j.result_digest]);
 if(job.rowCount!==1||ev.rowCount!==1)throw Error("concurrent result change");
 await client.query("COMMIT");return {...base,status:"snapshot_reworked",jobId,oldDigest:j.result_digest,newDigest:output.digest,createdAt:new Date(created).toISOString(),oldSnapshotTimestamp:oldTimestamp,oldCheckedAt:new Date(checked).toISOString(),newSnapshotTimestamp:output.result.timestamp,newBlock:output.result.blockNumber};
 }catch{if(client)await client.query("ROLLBACK").catch(()=>{});return {...base,status:"snapshot_rework_blocked",jobId,phase};}finally{client?.release();}
}
