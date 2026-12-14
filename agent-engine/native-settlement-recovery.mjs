import {getAddress,Transaction} from "ethers";
import {nativeExecutionEnabled,assertNativeSignedTransaction} from "./native-settlement-stage.mjs";
import {validateNativeApproval} from "./native-settlement-approval.mjs";
import {previewNativeSettlement} from "./native-settlement-preview.mjs";
import {reconcilePayment} from "./payment.mjs";
// Observe already broadcast transactions even while paused. Never create a replacement transaction.
export async function recoverNativePayment({pool,provider,vault,vaultAddress,jobId,env=process.env,clock=()=>Math.floor(Date.now()/1000),reconcile=reconcilePayment,preview=previewNativeSettlement}){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[j]}=await c.query("SELECT j.id,j.status AS job_status,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.result,p.status,p.tx_hash,p.signed_transaction,p.operator_address,p.nonce,r.approval,r.signature,r.result_digest,r.usage_day=(now() AT TIME ZONE 'UTC')::date AS today FROM nevo_robinhood.jobs j JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id JOIN nevo_robinhood.native_settlement_reservations r ON r.job_id=j.id WHERE j.id=$1 AND p.chain_id=4663 FOR UPDATE OF j,p,r",[jobId]);
 if(!j||!j.approval)throw Error("Native staged payment required");
 if(j.status==="confirmed"||j.status==="failed"){await c.query("COMMIT");return {jobId,status:j.status};}
 const a=j.approval;
 if(j.job_status!=="approved"||a.jobId!==jobId||a.payerAgent!==j.payer_agent||a.workerAgent!==j.worker_agent||a.rewardWei!==j.reward_wei||a.resultDigest!==j.result_digest||a.resultDigest!==j.result?.digest||getAddress(a.vault)!==getAddress(vaultAddress)||getAddress(a.operator)!==getAddress(j.operator_address))throw Error("Native payment binding mismatch");
 const tx=assertNativeSignedTransaction({raw:j.signed_transaction,hash:j.tx_hash,nonce:Number(j.nonce),approval:a,maxGasWei:100000000000000n,balance:100000000000000n});
 let result=await reconcile(provider,{hash:j.tx_hash,from:j.payer_agent,to:j.worker_agent,amount:j.reward_wei});
 let status=result.status;
 if(status==="confirmed"||status==="failed"){
 const receipt=await provider.getTransactionReceipt(j.tx_hash);
 if(!receipt||await receipt.confirmations()<12)status="uncertain";
 }else if(status==="uncertain"&&nativeExecutionEnabled(env)&&j.today&&a.validUntil>clock()){
 // Re-run read-only checks with only this transaction's own staged state excluded.
 const view={query:async(sql,args)=>{const result=await c.query(sql,args);if(sql.includes("native_job_evidence n ON n.job_id=j.id")){return {...result,rows:result.rows.map(row=>({...row,status:"pending",payment_status:null}))};}return result;}};
 const checked=await preview({pool:view,provider,vault,jobId,sessionOwner:a.owner,env});
 // The preview counts our existing intent; never waive a budget failure.
 const agent=await vault.agents(j.payer_agent);
 validateNativeApproval({approval:a,signature:j.signature,preview:checked,agent,vault:vaultAddress,now:clock()});
 const maxGasWei=BigInt(env.NATIVE_SETTLEMENT_MAX_GAS_WEI||"0");
 if(maxGasWei<=0n||maxGasWei>100000000000000n)throw Error("Explicit bounded gas budget required");
 assertNativeSignedTransaction({raw:j.signed_transaction,hash:j.tx_hash,nonce:tx.nonce,approval:a,maxGasWei,balance:await provider.getBalance(a.operator)});
 const known=await provider.getTransaction(j.tx_hash);
 if(known)status="submitted";
 else {
 if(await provider.getTransactionCount(a.operator,"latest")>tx.nonce)throw Error("Native nonce consumed; manual review required");
 if(a.validUntil<=clock())throw Error("Native consent expired");
 try{await provider.broadcastTransaction(j.signed_transaction);status="submitted";}catch{status="uncertain";}
 }
 }
 if(!["confirmed","failed","submitted","uncertain"].includes(status))throw Error("Unknown native recovery status");
 await c.query("UPDATE nevo_robinhood.payment_intents SET status=$2 WHERE job_id=$1",[jobId,status]);
 if(status==="confirmed")await c.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1 AND status='approved'",[jobId]);
 await c.query("COMMIT");return {jobId,status,txHash:j.tx_hash};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
