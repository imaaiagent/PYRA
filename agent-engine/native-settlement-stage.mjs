import {getAddress,Transaction,Interface} from "ethers";
import {previewNativeSettlement} from "./native-settlement-preview.mjs";
import {validateNativeApproval} from "./native-settlement-approval.mjs";
import {preparePayment} from "./payment.mjs";
import {assertFreshOperatorPayment,assertFreshNonce} from "./operator-payment-isolation.mjs";
const abi=new Interface(["function pay(uint256,uint256,uint256)"]);
export function nativeExecutionEnabled(env){return env.ROBINHOOD_SETTLEMENT_RELEASE==="true"&&env.NATIVE_SETTLEMENT_EXECUTION_ENABLED==="true"&&env.SETTLEMENT_PAUSED==="false"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot";}
export function assertNativeSignedTransaction({raw,hash,nonce,approval,maxGasWei,balance}){
 const tx=Transaction.from(raw),price=tx.maxFeePerGas??tx.gasPrice;
 if(tx.hash!==hash||tx.chainId!==4663n||tx.nonce!==nonce||tx.to!==getAddress(approval.vault)||tx.from!==getAddress(approval.operator)||tx.value!==0n||tx.data!==abi.encodeFunctionData("pay",[approval.payerAgent,approval.workerAgent,approval.rewardWei]))throw Error("Native signed transaction binding mismatch");
 if(typeof price!=="bigint"||price<=0n||tx.gasLimit<=0n||price*tx.gasLimit>maxGasWei||price*tx.gasLimit>balance)throw Error("Native gas budget exceeded");
 return tx;
}
// Both local and server paths share the global settlement transaction lock.
// An unresolved local reservation blocks automatic use of that operator, even for another job.
export async function assertNoUnresolvedLocalOperator(client,operator){
 const {rows:[local]}=await client.query("SELECT job_id FROM nevo_robinhood.local_settlement_attempts WHERE operator_address=$1 AND state IN ('prepared','submitted') LIMIT 1",[getAddress(operator).toLowerCase()]);
 if(local)throw Error("Operator has unresolved local settlement");
}
// Atomic staging only. No broadcast here. Recovery must independently validate before sending.
export async function stageNativePayment({pool,provider,vault,vaultAddress,signer,jobId,env=process.env,preview=previewNativeSettlement,prepare=preparePayment,clock=()=>Math.floor(Date.now()/1000)}){
 if(!nativeExecutionEnabled(env))throw Error("Native execution disabled");
 const operator=getAddress(await signer.getAddress()),c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",[operator.toLowerCase()]);
 const {rows:[j]}=await c.query("SELECT id,status,payer_agent::text FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
 if(!j||j.status!=="pending")throw Error("Pending native job required");
 const {rows:[local]}=await c.query("SELECT job_id FROM nevo_robinhood.local_settlement_attempts WHERE job_id=$1",[jobId]);
 if(local)throw Error("Local settlement attempt exists; automatic staging blocked");
 await assertNoUnresolvedLocalOperator(c,operator);
 const {rows:[r]}=await c.query("SELECT * FROM nevo_robinhood.native_settlement_reservations WHERE job_id=$1 AND expires_at>now() AND usage_day=(now() AT TIME ZONE 'UTC')::date FOR UPDATE",[jobId]);
 if(!r||r.approval.jobId!==jobId||String(r.payer_agent)!==j.payer_agent||r.approval.payerAgent!==j.payer_agent||String(r.reward_wei)!==r.approval.rewardWei||r.result_digest!==r.approval.resultDigest||getAddress(r.approval.operator)!==operator)throw Error("Current native reservation required");
 const checked=await preview({pool:c,provider,vault,jobId,sessionOwner:r.approval.owner,env});
 const agent=await vault.agents(j.payer_agent);
 validateNativeApproval({approval:r.approval,signature:r.signature,preview:checked,agent,vault:vaultAddress,now:clock()});
 const chainNonce=await assertFreshOperatorPayment({client:c,provider,agentId:j.payer_agent,operator});
 const {rows:[last]}=await c.query("SELECT max(nonce) AS nonce FROM (SELECT nonce FROM nevo_robinhood.payment_intents WHERE chain_id=4663 AND operator_address=$1 UNION ALL SELECT nonce FROM nevo_robinhood.local_settlement_attempts WHERE operator_address=$1 AND state IN (\'confirmed\',\'failed\')) AS used_nonces",[operator.toLowerCase()]);
 const nonce=assertFreshNonce(chainNonce,last.nonce);
 const maxGasWei=BigInt(env.NATIVE_SETTLEMENT_MAX_GAS_WEI||"0");
 if(maxGasWei<=0n||maxGasWei>100000000000000n)throw Error("Explicit bounded gas budget required");
 const balance=await provider.getBalance(operator);
 const raw=await prepare({provider,signer,from:BigInt(r.approval.payerAgent),to:BigInt(r.approval.workerAgent),amount:BigInt(r.approval.rewardWei),nonce});
 assertNativeSignedTransaction({raw:raw.raw,hash:raw.hash,nonce,approval:r.approval,maxGasWei,balance});
 if(r.approval.validUntil<=clock())throw Error("Native consent expired during preparation");
 await c.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,tx_hash,signed_transaction,status) VALUES($1,4663,$2,$3,$4,$5,'signed')",[jobId,operator.toLowerCase(),nonce,raw.hash,raw.raw]);
 const updated=await c.query("UPDATE nevo_robinhood.jobs SET status='approved',approved_at=now() WHERE id=$1 AND status='pending'",[jobId]);
 if(updated.rowCount!==1)throw Error("Native job transition failed");
 await c.query("COMMIT");return {jobId,txHash:raw.hash,status:"signed",broadcast:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
