import {Contract,id,keccak256} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {reviewJournaledFeeReceipt} from "./protocol-fee-journal-recovery.mjs";
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,reservationReleased:false,accountingUpdated:false};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hash=/^0x[0-9a-f]{64}$/;
// A missing hash, expired voucher or unchanged nonce is not proof that no
// signature escaped. All reserved jobs remain locked, even after expiry.
export function classifyFeeRecovery({reservation:r,attempt:a,hashRecord:h,outcome:o,settled,chainTimestamp}={}){
 const result=status=>({...closed,status});
 if(typeof settled!=="boolean"||!Number.isSafeInteger(chainTimestamp)||chainTimestamp<=0)return result("recovery_observation_invalid");
 if(!r)return result(a||h||o||settled?"recovery_journal_inconsistent":"no_fee_reservation");
 if(!Number.isSafeInteger(Number(r.deadline))||Number(r.deadline)<=0||a&&a.job_id!==r.job_id||h&&(!a||h.job_id!==r.job_id||!hash.test(h.tx_hash||""))||o&&(!h||o.job_id!==r.job_id||o.tx_hash!==h.tx_hash))return result("recovery_journal_inconsistent");
 if(o){
 if(o.status==="confirmed"&&settled)return result("confirmed_accounting_recheck_required");
 if(o.status==="reverted"&&!settled)return result("reverted_terminal_no_retry");
 return result("recovery_journal_inconsistent");
 }
 if(h)return result("canonical_receipt_review_required");
 if(settled)return result("settled_without_recorded_hash_manual_reconciliation");
 if(a)return result("attempt_hash_unknown_manual_reconciliation");
 if(chainTimestamp>Number(r.deadline))return result("expired_reservation_locked_manual_review");
 return result("reservation_pending_no_automatic_execution");
}
// Private read-only diagnostic. No unlock, deletion, replacement, signing,
// transaction submission or state change. A future recovery migration needs
// independent review; a stalled job is safer than duplicate payment.
export async function inspectFeeRecovery({pool,provider,jobId,env=process.env}={}){
 if(env.VERION_PROTOCOL_FEE_RECOVERY_INSPECTION!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.VERION_PROTOCOL_FEE_BROADCAST_ENABLED==="true"||!uuid.test(jobId||"")||jobId!==env.VERION_PROTOCOL_FEE_TEST_JOB_ID||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)return {...closed,status:"disabled"};
 let c;
 try{
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.timestamp)||!Number.isSafeInteger(head.number)||keccak256(await provider.getCode(d.router,head.number))!==d.routerCodeHash||keccak256(await provider.getCode(d.routeAddress,head.number))!==d.routeCodeHash)throw Error("Chain identity mismatch");
 c=await pool.connect();await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");await c.query("SET LOCAL statement_timeout='10s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
 const {rows:[job]}=await c.query("SELECT id,payer_agent::text,worker_agent::text,reward_wei::text,result->>'digest' AS result_digest,status FROM nevo_robinhood.jobs WHERE id=$1",[jobId]);
 if(!job)throw Error("Missing job");
 const records={};
 for(const [key,table] of Object.entries({reservation:"protocol_fee_reservations",attempt:"protocol_fee_attempts",hashRecord:"protocol_fee_hashes",outcome:"protocol_fee_outcomes"})){
 const {rows:[r]}=await c.query("SELECT * FROM nevo_robinhood."+table+" WHERE job_id=$1",[jobId]);records[key]=r;
 }
 const router=new Contract(d.router,["function settled(bytes32) view returns(bool)"],provider);
 const settled=await router.settled(id("VERION_JOB_V1:"+jobId),{blockTag:head.number});
 const result=classifyFeeRecovery({...records,settled,chainTimestamp:head.timestamp});
 if(["canonical_receipt_review_required","confirmed_accounting_recheck_required","reverted_terminal_no_retry"].includes(result.status)){
 const identity=await readJournaledFeeIdentity({client:c,jobId});
 if(!identity)throw Error("Missing owner identity");
 const review=await reviewJournaledFeeReceipt({provider,binding:identity.binding,job,...records});
 result.receiptReview=review.status;
 }
 if((await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getNetwork()).chainId!==4663n)throw Error("Observation changed");
 await c.query("ROLLBACK");return {...result,jobId,block:head.number};
 }catch{if(c)await c.query("ROLLBACK").catch(()=>{});return {...closed,status:"recovery_inspection_blocked"};}finally{if(c)c.release();}
}
