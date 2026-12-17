import {getAddress} from "ethers";
import {reviewJournaledFeeExecution} from "./protocol-fee-execution-review.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {rehearseAuthenticatedFeeEnvelope} from "./protocol-fee-authenticated-envelope.mjs";
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,retryAllowed:false,providerEnforcementVerified:false};
const flags=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED"];
// Isolated CI worker rehearsal. Commit a single attempt BEFORE invoking the
// in-process signing mock. Any prior attempt is a terminal manual-review
// state for this worker, even if no hash or response was obtained.
export async function rehearseFeeWorker({pool,jobId,authorization,verifierSignature,deadline,unsigned,observation,fixtureAuthKey,fixtureSecret,fixtureTransport,env={},clock=Date.now}={}){
 const result=(status,extra={})=>({...closed,status,...extra});
 let url;
 try{url=new URL(env.ROBINHOOD_DATABASE_URL);}catch{return result("disabled");}
 if(env.VERION_PROTOCOL_FEE_WORKER_FIXTURE!=="isolated-ci-only"||env.VERION_PROTOCOL_FEE_AUTH_FIXTURE!=="isolated-ci-only"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true")||!["localhost","127.0.0.1"].includes(url.hostname)||url.pathname!=="/verion_fee_ci"||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||!/^81000000-0000-4000-8000-[0-9a-f]{12}$/.test(jobId||"")||Object.keys(env).some(k=>/^(VERION_PROTOCOL_FEE|STANDARD_PRIVY)_RUNTIME_(AUTH_KEY|APP_SECRET)$/.test(k)&&env[k])||typeof fixtureTransport!=="function")return result("disabled");
 let c,committed=false;
 const args={jobId,authorization,verifierSignature,deadline,unsigned,observation};
 try{
 c=await pool.connect();await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");
 const {rows:[db]}=await c.query("SELECT current_database() AS name");
 if(db?.name!=="verion_fee_ci")throw Error("Not fixture");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[j]}=await c.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
 if(j?.status!=="pending"||j.approval_signature!==null)throw Error("Job not eligible");
 const {rows:[old]}=await c.query("SELECT job_id FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId]);
 if(old){
  const {rows:[known]}=await c.query("SELECT tx_hash FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=$1",[jobId]);
  await c.query("ROLLBACK");return result(known?"existing_hash_receipt_review":"existing_attempt_manual_review",{jobId});
 }
 const reviewed=await reviewJournaledFeeExecution({client:c,...args});
 const identity=await readJournaledFeeIdentity({client:c,jobId});
 if(reviewed.status!=="fee_envelope_candidate_reviewed"||!identity||reviewed.paymentAuthorized!==false||reviewed.broadcast!==false)throw Error("Envelope not eligible");
 await c.query("INSERT INTO nevo_robinhood.protocol_fee_attempts(job_id,gas_wallet,nonce,envelope_digest,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[jobId,getAddress(identity.binding.gasWallet).toLowerCase(),reviewed.nonce,reviewed.envelopeDigest,reviewed.maximumNetworkFeeWei,reviewed.feeWei,authorization.now]);
 await c.query("COMMIT");committed=true;
 // A committed attempt is the one-shot fence. No retry on timeout, lost
 // response, crash, or a subsequent invocation. No raw transaction retained.
 await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 const verified=await rehearseAuthenticatedFeeEnvelope({client:c,...args,fixtureAuthKey,fixtureSecret,fixtureTransport,env,clock});
 await c.query("ROLLBACK");
 if(verified.status!=="isolated_authenticated_fee_envelope_verified"||!/^0x[0-9a-f]{64}$/.test(verified.signedTxHash||""))throw Error("Response not verified");
 // Persist only the cryptographically derived hash before any future
 // submission boundary. This rehearsal never submits anything.
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[current]}=await c.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
 const {rows:[attempt]}=await c.query("SELECT envelope_digest FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId]);
 const {rows:[known]}=await c.query("SELECT tx_hash FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=$1",[jobId]);
 if(current?.status!=="pending"||attempt?.envelope_digest!==verified.envelopeDigest||known)throw Error("Hash fence changed");
 await c.query("INSERT INTO nevo_robinhood.protocol_fee_hashes(job_id,tx_hash) VALUES($1,$2)",[jobId,verified.signedTxHash]);
 await c.query("COMMIT");
 return result("isolated_worker_hash_journaled",{jobId,attemptDurable:true,signatureVerified:true,hashDurable:true,txHash:verified.signedTxHash,envelopeDigest:verified.envelopeDigest});
 }catch{
 if(c)await c.query("ROLLBACK").catch(()=>{});
 return result(committed?"attempt_response_unknown_manual_review":"worker_rehearsal_blocked",{jobId});
 }finally{if(c)c.release();}
}
