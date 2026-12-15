import {Transaction,getAddress,keccak256} from "ethers";
import {assertRouterPilot,prepareRouterRelay,runRouterIssuerOnce,runRouterRecoveryOnce} from "./router-pilot-worker.mjs";
import {reconcileRouterIntent} from "./router-intent.mjs";
const addr=x=>getAddress(x).toLowerCase();
export async function runRouterRelayOnce({pool,provider,signer,env=process.env}){
 if(env.ROUTER_BROADCAST_PILOT_ENABLED!=="true"||env.ROUTER_RELAYER_WORKER_ENABLED!=="true")return {status:"disabled"};
 const jobId=env.ROUTER_TEST_JOB_ID;
 assertRouterPilot(env,jobId,env.ROUTER_TEST_OWNER);
 const relayer=addr(await signer.getAddress());
 if(relayer!==addr(env.ROUTER_RELAYER_ADDRESS)||relayer===addr(env.ROUTER_VERIFIER_ADDRESS)||relayer===addr(env.ROUTER_TEST_OWNER))throw Error("Relayer identity mismatch");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const c=await pool.connect();
 let attempt;
 try{
  await c.query("BEGIN");
  await c.query("SELECT pg_advisory_xact_lock(4663,8136)");
  const {rows:[existing]}=await c.query("SELECT * FROM nevo_robinhood.router_relay_attempts WHERE job_id=$1",[jobId]);
  if(existing){attempt=existing;}
  else{
   const prepared=await prepareRouterRelay({pool:c,provider,env,relayerAddress:relayer});
   if(prepared.status!=="prepared"){await c.query("COMMIT");return prepared;}
   const nonce=await provider.getTransactionCount(relayer,"latest");
   if(nonce!==await provider.getTransactionCount(relayer,"pending"))throw Error("Relayer has unresolved nonce");
   const tx={...prepared.transaction,nonce,type:2};
   const raw=await signer.signTransaction(tx),parsed=Transaction.from(raw);
   if(!parsed.hash||addr(parsed.from)!==relayer||addr(parsed.to)!==addr(tx.to)||parsed.data!==tx.data||parsed.value!==0n||parsed.chainId!==4663n||parsed.nonce!==nonce||parsed.gasLimit!==tx.gasLimit||parsed.maxFeePerGas!==tx.maxFeePerGas||parsed.maxPriorityFeePerGas!==tx.maxPriorityFeePerGas)throw Error("Signed relay mismatch");
   attempt={job_id:jobId,relayer,nonce,tx_hash:parsed.hash,raw_tx:raw.toLowerCase()};
   await c.query("INSERT INTO nevo_robinhood.router_relay_attempts(job_id,relayer,nonce,tx_hash,raw_tx) VALUES($1,$2,$3,$4,$5)",[jobId,relayer,nonce,attempt.tx_hash,attempt.raw_tx]);
  }
  await c.query("COMMIT");
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
 if(attempt.relayer!==relayer||keccak256(attempt.raw_tx)!==attempt.tx_hash)throw Error("Stored relay mismatch");
 const receipt=await provider.getTransactionReceipt(attempt.tx_hash);
 if(receipt)return reconcileRouterIntent({pool,provider,jobId,txHash:attempt.tx_hash});
 if(await provider.getTransaction(attempt.tx_hash))return {status:"pending",jobId,txHash:attempt.tx_hash};
 // Revalidate current policy before broadcasting the same persisted bytes.
 const prepared=await prepareRouterRelay({pool,provider,env,relayerAddress:relayer});
 if(prepared.status!=="prepared")return {status:prepared.status};
 const tx=Transaction.from(attempt.raw_tx);
 if(addr(tx.from)!==relayer||addr(tx.to)!==addr(prepared.transaction.to)||tx.data!==prepared.transaction.data||tx.value!==0n||tx.chainId!==4663n||tx.nonce!==Number(attempt.nonce)||tx.gasLimit*tx.maxFeePerGas>BigInt(env.ROUTER_MAX_TX_GAS_WEI))throw Error("Persisted transaction no longer authorized");
 if(await provider.getTransactionCount(relayer,"latest")!==tx.nonce||await provider.getTransactionCount(relayer,"pending")!==tx.nonce)return {status:"nonce_review_required"};
 try{const sent=await provider.broadcastTransaction(attempt.raw_tx);if(sent.hash!==attempt.tx_hash)throw Error("Broadcast hash mismatch");return {status:"submitted",jobId,txHash:attempt.tx_hash};}
 catch{return {status:"broadcast_uncertain",jobId,txHash:attempt.tx_hash};}
}
// Explicit dependency injection: signer keys are never read by this module.
export async function runRouterRuntimeTick({pool,provider,issuer,signer,env=process.env,cursor}){
 if(env.ROUTER_RUNTIME_ENABLED!=="true")return {status:"disabled"};
 const out={};
 if(env.ROUTER_RECOVERY_WORKER_ENABLED==="true"){
  const {rows:[intent]}=await pool.query("SELECT status FROM nevo_robinhood.router_intents WHERE job_id=$1",[env.ROUTER_TEST_JOB_ID]);
  if(intent)out.recovery=await runRouterRecoveryOnce({pool,provider,env,cursor});
 }
 if(out.recovery?.paymentConfirmed)return {status:"confirmed",...out};
 if(env.ROUTER_ISSUER_WORKER_ENABLED==="true"){
  const {rows:[r]}=await pool.query("SELECT status FROM nevo_robinhood.router_intents WHERE job_id=$1",[env.ROUTER_TEST_JOB_ID]);
  if(!r)out.issuer=await runRouterIssuerOnce({pool,provider,issuer,env});
 }
 if(env.ROUTER_BROADCAST_PILOT_ENABLED==="true")out.relay=await runRouterRelayOnce({pool,provider,signer,env});
 return {status:"tick",...out};
}
