import {classifyMissingLocalTransaction} from "./local-settlement-diagnostics.mjs";
import {getAddress} from "ethers";
import {assertFreshOperatorPayment,assertFreshNonce} from "./operator-payment-isolation.mjs";
import {previewNativeSettlement} from "./native-settlement-preview.mjs";
import {validateNativeApproval} from "./native-settlement-approval.mjs";
import {inspectLocalSettlement} from "./local-settlement-receipt.mjs";
const enabled=e=>e.LOCAL_SETTLEMENT_PILOT_ENABLED==="true"&&e.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&e.ROBINHOOD_SETTLEMENT_RELEASE!=="true"&&e.NATIVE_SETTLEMENT_EXECUTION_ENABLED!=="true";
export async function prepareLocalAttempt({pool,provider,vault,vaultAddress,jobId,sessionOwner,env=process.env,preview=previewNativeSettlement,clock=()=>Math.floor(Date.now()/1000)}){
 if(!enabled(env)||jobId!==env.LOCAL_SETTLEMENT_TEST_JOB_ID)throw Error("Local pilot disabled or job not selected");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[r]}=await c.query("SELECT r.*,j.status FROM nevo_robinhood.native_settlement_reservations r JOIN nevo_robinhood.jobs j ON j.id=r.job_id WHERE r.job_id=$1 AND r.expires_at>now() FOR UPDATE OF r,j",[jobId]);
 if(!r||r.status!=="pending"||getAddress(r.approval.owner)!==getAddress(sessionOwner))throw Error("Current owner consent required");
 const {rows:[local]}=await c.query("SELECT * FROM nevo_robinhood.local_settlement_attempts WHERE job_id=$1 FOR UPDATE",[jobId]);
 if(local&&(local.state!=="prepared"||local.tx_hash))throw Error("Existing local attempt; reconcile before retrying");
 const a=r.approval,checked=await preview({pool:c,provider,vault,jobId,sessionOwner,env,renewingLocal:!!local});
 validateNativeApproval({approval:a,signature:r.signature,preview:checked,agent:await vault.agents(a.payerAgent),vault:vaultAddress,now:clock()});
 const operator=getAddress(a.operator).toLowerCase();
 await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",[operator]);
 const {rows:[serverAttempt]}=await c.query("SELECT job_id FROM nevo_robinhood.payment_intents WHERE chain_id=4663 AND operator_address=$1 AND status IN ('prepared','signed','submitted','uncertain') LIMIT 1",[operator]);
 if(serverAttempt)throw Error("Existing local attempt; reconcile before retrying");
 const {rows:[otherLocal]}=await c.query("SELECT job_id FROM nevo_robinhood.local_settlement_attempts WHERE operator_address=$1 AND job_id<>$2 AND state IN ('prepared','submitted') LIMIT 1",[operator,jobId]);
 if(otherLocal)throw Error("Existing local attempt; reconcile before retrying");
 const head=await provider.getBlock("latest"),nonce=local?await provider.getTransactionCount(operator,"pending"):await assertFreshOperatorPayment({client:c,provider,agentId:a.payerAgent,operator});
 const maxGasWei=BigInt(env.LOCAL_SETTLEMENT_MAX_GAS_WEI||"0");
 if(!Number.isSafeInteger(nonce)||nonce<0||!Number.isSafeInteger(head?.number)||head.number<1||!Number.isSafeInteger(head.timestamp)||head.timestamp<1||maxGasWei<=0n||maxGasWei>100000000000000n)throw Error("Invalid pilot parameters");
 if(await provider.getBalance(operator)<maxGasWei)throw Error("Insufficient operator gas");
 const {rows:[serverNonce]}=await c.query("SELECT max(nonce) AS nonce FROM nevo_robinhood.payment_intents WHERE chain_id=4663 AND operator_address=$1",[operator]);
 if(serverNonce?.nonce!=null&&BigInt(serverNonce.nonce)>=BigInt(nonce))throw Error("Existing local attempt; reconcile before retrying");
 if(local){
 const latest=await provider.getTransactionCount(operator,"latest");
 if(local.operator_address!==operator||BigInt(local.nonce)!==BigInt(nonce)||latest!==nonce||BigInt(local.max_gas_wei)!==maxGasWei)throw Error("Existing local attempt; reconcile before retrying");
 if(local.recovery_hash){const [tx,receipt]=await Promise.all([provider.getTransaction(local.recovery_hash),provider.getTransactionReceipt(local.recovery_hash)]);if(tx||receipt)throw Error("Existing local attempt; reconcile before retrying");}
 await c.query("COMMIT");return {jobId,approval:a,nonce,maxGasWei:String(maxGasWei),prepared:true,paymentConfirmed:false,...(local.recovery_hash?{previousHash:local.recovery_hash}:{})};
 }
 const {rows:[lastLocal]}=await c.query("SELECT max(nonce) AS nonce FROM nevo_robinhood.local_settlement_attempts WHERE operator_address=$1",[operator]);
 assertFreshNonce(nonce,lastLocal.nonce);
 const {rowCount}=await c.query("INSERT INTO nevo_robinhood.local_settlement_attempts(job_id,operator_address,nonce,attempt_block,attempt_timestamp,max_gas_wei) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",[jobId,operator,nonce,head.number,head.timestamp,String(maxGasWei)]);
 if(rowCount!==1)throw Error("Existing local attempt; reconcile before retrying");
 await c.query("COMMIT");return {jobId,approval:a,nonce,maxGasWei:String(maxGasWei),prepared:true,paymentConfirmed:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function reconcileLocalAttempt({pool,provider,vault,jobId,sessionOwner,hash,inspect=inspectLocalSettlement}){
 if(!/^0x[0-9a-f]{64}$/i.test(hash||""))throw Error("Invalid transaction hash");
 hash=hash.toLowerCase();
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[r]}=await c.query("SELECT a.*,r.approval,j.status AS job_status,j.result,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text FROM nevo_robinhood.local_settlement_attempts a JOIN nevo_robinhood.native_settlement_reservations r ON r.job_id=a.job_id JOIN nevo_robinhood.jobs j ON j.id=a.job_id WHERE a.job_id=$1 FOR UPDATE OF a,r,j",[jobId]);
 if(!r||getAddress(r.approval.owner)!==getAddress(sessionOwner)||getAddress((await vault.agents(r.payer_agent)).owner)!==getAddress(sessionOwner))throw Error("Owner required");
 if(r.tx_hash&&r.tx_hash!==hash&&(!r.recovery_hash||r.state!=="submitted"))throw Error("Attempt already bound to another transaction");
 if(r.state==="confirmed"||r.state==="failed"){await c.query("COMMIT");return {jobId,status:r.state,paymentConfirmed:r.state==="confirmed",hash};}
 const a=r.approval;
 if(r.job_status!=="pending"||a.jobId!==jobId||a.payerAgent!==r.payer_agent||a.workerAgent!==r.worker_agent||a.rewardWei!==r.reward_wei||a.resultDigest!==r.result?.digest)throw Error("Local job binding mismatch");
 const tx=await provider.getTransaction(hash);
 if(!tx){
 const diagnostic=await classifyMissingLocalTransaction({provider,operator:r.operator_address,nonce:r.nonce,hash});
 await c.query("COMMIT");return {jobId,hash,...diagnostic};
 }
 if(BigInt(tx.nonce)!==BigInt(r.nonce))throw Error("Local nonce mismatch");
 const checked=await inspect({provider,approval:a,hash,attemptBlock:Number(r.attempt_block),attemptTimestamp:Number(r.attempt_timestamp),maxGasWei:BigInt(r.max_gas_wei)});
 if(checked.status==="not_found"){await c.query("COMMIT");return {jobId,...checked};}
 const {rows:[existing]}=await c.query("SELECT job_id FROM nevo_robinhood.payment_intents WHERE job_id=$1 OR tx_hash=$2",[jobId,hash]);
 if(existing)throw Error("Payment intent already exists");
 // During an explicit recovery, either exact-nonce candidate may be mined. Never replace a pending binding with another pending candidate.
 if(r.recovery_hash&&r.tx_hash&&r.tx_hash!==hash&&checked.status!=="confirmed"&&checked.status!=="failed"){await c.query("COMMIT");return {jobId,hash,...checked};}
 const state=checked.paymentConfirmed?"confirmed":checked.status==="failed"?"failed":"submitted";
 await c.query("UPDATE nevo_robinhood.local_settlement_attempts SET tx_hash=$2,state=$3 WHERE job_id=$1",[jobId,hash,state]);
 // Local receipts are counted separately from server-signed intents; complete only after canonical confirmation.
 if(checked.paymentConfirmed){const updated=await c.query("UPDATE nevo_robinhood.jobs SET status='completed',approved_at=now() WHERE id=$1 AND status='pending'",[jobId]);if(updated.rowCount!==1)throw Error("Local completion transition failed");}
 await c.query("COMMIT");return {jobId,...checked};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
