import {reconcileLocalAttempt} from "./local-settlement-attempt.mjs";
import {localSettlementError} from "./local-settlement-diagnostics.mjs";
const hashPattern=/^0x[0-9a-f]{64}$/i;
const addressPattern=/^0x[0-9a-f]{40}$/i;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Restrict to the already configured single local pilot job. Never stage, sign, broadcast or renew.
export function localReconciliationEnabled(env=process.env){
 return env.LOCAL_SETTLEMENT_PILOT_ENABLED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&env.ROBINHOOD_SETTLEMENT_RELEASE!=="true"&&env.NATIVE_SETTLEMENT_EXECUTION_ENABLED!=="true"&&uuidPattern.test(env.LOCAL_SETTLEMENT_TEST_JOB_ID||"");
}
export async function reconcileKnownLocalPayment({pool,provider,vault,env=process.env,reconcile=reconcileLocalAttempt,report=()=>{}}){
 if(!localReconciliationEnabled(env))return {status:"disabled",checked:0};
 const jobId=env.LOCAL_SETTLEMENT_TEST_JOB_ID;
 const {rows:[row]}=await pool.query("SELECT a.job_id,a.tx_hash,a.recovery_hash,r.approval->>'owner' AS owner FROM nevo_robinhood.local_settlement_attempts a JOIN nevo_robinhood.native_settlement_reservations r ON r.job_id=a.job_id JOIN nevo_robinhood.jobs j ON j.id=a.job_id WHERE a.job_id=$1 AND a.state IN ('prepared','submitted') AND j.status='pending' AND (a.tx_hash IS NOT NULL OR a.recovery_hash IS NOT NULL)",[jobId]);
 if(!row||row.job_id!==jobId||!addressPattern.test(row.owner||""))return {status:"idle",checked:0};
 const hashes=[...new Set([row.tx_hash,row.recovery_hash].filter(h=>hashPattern.test(h||"")).map(h=>h.toLowerCase()))];
 let checked=0;
 for(const hash of hashes){
  checked++;
  try{
   const result=await reconcile({pool,provider,vault,jobId,sessionOwner:row.owner,hash});
   if(result?.paymentConfirmed===true&&result.status==="confirmed")return {status:"confirmed",checked};
   if(result?.status==="failed")return {status:"failed",checked};
  }catch(error){report(localSettlementError(error));}
 }
 return {status:"unresolved",checked};
}
export function startLocalReconciliation({pool,provider,vault,env=process.env,report=()=>{},intervalMs=30000}){
 if(!localReconciliationEnabled(env))return ()=>{};
 let busy=false,stopped=false;
 async function tick(){
  if(busy||stopped)return;
  busy=true;
  try{const result=await reconcileKnownLocalPayment({pool,provider,vault,env,report});if(result.status==="confirmed"||result.status==="failed")report("Existing local payment "+result.status);}
  catch{report("Local reconciliation check unavailable");}
  finally{busy=false;}
 }
 const timer=setInterval(tick,Math.max(15000,intervalMs));timer.unref?.();
 void tick();
 return ()=>{stopped=true;clearInterval(timer);};
}
