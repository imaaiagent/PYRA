import {versionedWorkerGate,assertVersionedSchemaActive} from "./protocol-fee-versioned-live-gate.mjs";
import {assertLegacyFeeGeneration} from "./protocol-fee-generation-fence.mjs";
import {getAddress} from "ethers";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {reviewJournaledFeeReceipt} from "./protocol-fee-journal-recovery.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const base={paymentAuthorized:false,broadcast:false,retryAllowed:false,collectionEnabled:false,accountingUpdated:false};
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED"];
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const uint=x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const addr=x=>getAddress(x).toLowerCase();
const same=(row,keys,values)=>!!row&&keys.every((k,i)=>String(row[k])===String(values[i]));
// Private transaction primitive, NOT a public endpoint. Caller holds the
// common advisory lock and supplies the exact result of canonical review.
// Exported to exercise SQL with synthetic CI receipts, not to grant authority.
export async function persistReviewedFeeOutcome(c,{observed:o,reservation:r,attempt:a,job,generation=1,versionedRelease}){
 if(!Number.isSafeInteger(generation)||generation<1)throw Error("Unknown fee generation");
 const versioned=generation>=3,successor=generation>=2;
 // No new production accounting entrypoint: versioned writes are
 // explicitly confined to the disposable database until a reviewed release.
 if(versioned){
  const {rows:[db]}=await c.query("SELECT current_database() AS name");
  if(db?.name!=="verion_coordination_test"){
   if(db?.name!=="railway"||!versionedWorkerGate({...versionedRelease,role:"payment"}))throw Error("Versioned accounting release blocked");
   await assertVersionedSchemaActive(c,versionedRelease.env);
  }
 }
 const hashTable=versioned?"protocol_fee_versioned_hashes":successor?"protocol_fee_generation_hashes":"protocol_fee_hashes",outcomeTable=versioned?"protocol_fee_versioned_outcomes":successor?"protocol_fee_generation_outcomes":"protocol_fee_outcomes";
 if(successor&&(o.generation!==generation||a.generation!==generation||a.proof_digest!==r.proof_digest||a.voucher_digest!==r.voucher_digest))throw Error("Generation outcome mismatch");
 if(o?.receiptVerified!==true||o.paymentAuthorized!==false||o.broadcast!==false||o.retryAllowed!==false||o.proofDigest!==r.proof_digest||o.jobId!==job.id||!hash(o.txHash)||!hash(o.blockHash)||!Number.isSafeInteger(o.blockNumber)||o.blockNumber<1||!uint(o.actualNetworkFeeWei)||BigInt(o.actualNetworkFeeWei)>BigInt(a.maximum_network_fee_wei)||!["protocol_fee_receipt_observed","fee_receipt_reverted"].includes(o.status))throw Error("Unverified accounting outcome");
 const {rows:[hashRecord]}=await c.query("SELECT "+(versioned?"tx_hash,envelope_digest,generation":successor?"tx_hash,envelope_digest":"tx_hash")+" FROM nevo_robinhood."+hashTable+" WHERE job_id=$1",[job.id]);
 if(successor&&(hashRecord?.envelope_digest!==a.envelope_digest||(versioned&&hashRecord.generation!==generation)))throw Error("Generation hash envelope mismatch");
 if(r.job_id!==job.id||a.job_id!==job.id||hashRecord?.tx_hash!==o.txHash||addr(a.gas_wallet)!==addr(r.gas_wallet))throw Error("Accounting hash journal mismatch");
 const success=o.status==="protocol_fee_receipt_observed",fee=success?o.amountWei:"0",index=success?o.eventIndex:null;
 if(success&&(o.chainId!==4663||o.source!=="platform_fee"||!uint(fee)||BigInt(fee)<=0n||fee!==String(r.fee_wei)||o.rewardWei!==String(r.reward_wei)||addr(o.treasuryAddress)!==addr(d.treasury)||addr(o.feePayerAddress)!==addr(a.gas_wallet)||!Number.isSafeInteger(index)||index<0))throw Error("Fee receipt mismatch");
 const values=[job.id,o.txHash,success?"confirmed":"reverted",o.blockNumber,o.blockHash,o.actualNetworkFeeWei,fee,index];
 const {rows:[old]}=await c.query("SELECT * FROM nevo_robinhood."+outcomeTable+" WHERE job_id=$1",[job.id]);
 if(old){
 if(!same(old,["job_id","tx_hash","status","block_number","block_hash","actual_network_fee_wei","fee_wei","event_index"],values)||(successor&&old.proof_digest!==r.proof_digest)||(versioned&&old.generation!==generation))throw Error("Outcome drift");
 }else{
 if(job.status!=="pending")throw Error("Job not pending");
 if(versioned)await c.query("INSERT INTO nevo_robinhood.protocol_fee_versioned_outcomes(job_id,tx_hash,status,block_number,block_hash,actual_network_fee_wei,fee_wei,event_index,proof_digest,generation) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[...values,r.proof_digest,generation]);
 else if(successor)await c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_outcomes(job_id,tx_hash,status,block_number,block_hash,actual_network_fee_wei,fee_wei,event_index,proof_digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",[...values,r.proof_digest]);
 else await c.query("INSERT INTO nevo_robinhood.protocol_fee_outcomes(job_id,tx_hash,status,block_number,block_hash,actual_network_fee_wei,fee_wei,event_index) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",values);
 if(success){
 const changed=await c.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1 AND status='pending'",[job.id]);if(changed.rowCount!==1)throw Error("Job completion mismatch");
 const revenue=[4663,o.txHash,index,"platform_fee",addr(d.treasury),fee,o.blockNumber];
 await c.query("INSERT INTO nevo_robinhood.revenue_receipts(chain_id,tx_hash,event_index,source,treasury_address,amount_wei,block_number) VALUES($1,$2,$3,$4,$5,$6,$7)",revenue);
 await c.query("INSERT INTO nevo_robinhood.protocol_fee_receipt_links(job_id,chain_id,tx_hash,event_index,block_hash,route_address,route_code_hash,fee_payer_address,reward_wei,fee_wei) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[job.id,4663,o.txHash,index,o.blockHash,addr(d.routeAddress),d.routeCodeHash,addr(a.gas_wallet),String(r.reward_wei),fee]);
 }
 }
 const {rows:[state]}=await c.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[job.id]);
 const {rows:payments}=await c.query("SELECT tx_hash FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1 OR tx_hash=$2",[job.id,o.txHash]);
 const {rows:links}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_receipt_links WHERE job_id=$1 OR tx_hash=$2",[job.id,o.txHash]);
 const {rows:revenues}=await c.query("SELECT * FROM nevo_robinhood.revenue_receipts WHERE chain_id=4663 AND tx_hash=$1",[o.txHash]);
 if(success){
 if(state?.status!=="completed"||payments.length!==1||payments[0].tx_hash!==o.txHash||links.length!==1||revenues.length!==1||!same(links[0],["job_id","chain_id","tx_hash","event_index","block_hash","route_address","route_code_hash","fee_payer_address","reward_wei","fee_wei"],[job.id,4663,o.txHash,index,o.blockHash,addr(d.routeAddress),d.routeCodeHash,addr(a.gas_wallet),String(r.reward_wei),fee])||!same(revenues[0],["chain_id","tx_hash","event_index","source","treasury_address","amount_wei","block_number"],[4663,o.txHash,index,"platform_fee",addr(d.treasury),fee,o.blockNumber]))throw Error("Fee ledger mismatch");
 }else if(state?.status!=="pending"||payments.length||links.length||revenues.length)throw Error("Reverted fee outcome cannot produce payment or revenue");
 return {...base,status:old?"fee_accounting_already_recorded":"fee_accounting_recorded",accountingUpdated:!old,jobId:job.id,txHash:o.txHash,jobCompleted:success,feeWei:fee,actualNetworkFeeWei:o.actualNetworkFeeWei};
}
// Internal candidate, not called at startup or from any API. Reload the
// historical signed fee-wallet identity from locked durable storage.
// No browser-supplied binding or legacy wallet is accepted.
export async function reconcileJournaledFeeAccounting({pool,provider,env=process.env}={}){
 const jobId=env.VERION_PROTOCOL_FEE_ACCOUNTING_JOB_ID;
 if(env.VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED!=="true"||env.VERION_PROTOCOL_FEE_ACCOUNTING_ACK!=="canonical-paid-route-receipt-v1"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true")||!uuid(jobId)||!hash(env.VERION_PROTOCOL_FEE_ACCOUNTING_PROOF_DIGEST)||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||!env.VERION_PROTOCOL_FEE_POLICY_ID||!env.STANDARD_PRIVY_TEST_POLICY_ID||env.VERION_PROTOCOL_FEE_POLICY_ID===env.STANDARD_PRIVY_TEST_POLICY_ID||env.VERION_PROTOCOL_FEE_BROADCAST_ENABLED==="true")return {...base,status:"disabled"};
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[job]}=await c.query("SELECT id,payer_agent::text,worker_agent::text,reward_wei::text,result->>'digest' AS result_digest,status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
 await assertLegacyFeeGeneration({client:c,jobId});
 const {rows:[reservation]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[jobId]);
 const {rows:[attempt]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId]);
 const {rows:[hashRecord]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=$1",[jobId]);
 if(!job||!reservation||reservation.proof_digest!==env.VERION_PROTOCOL_FEE_ACCOUNTING_PROOF_DIGEST||!attempt)throw Error("Missing exact fee accounting journal");
 const identity=await readJournaledFeeIdentity({client:c,jobId});
 if(!identity||identity.binding.policyId!==env.VERION_PROTOCOL_FEE_POLICY_ID||identity.legacy.policyId!==env.STANDARD_PRIVY_TEST_POLICY_ID||identity.binding.agentId!==job.payer_agent||identity.binding.rewardWei!==job.reward_wei||identity.binding.feeWei!==String(reservation.fee_wei)||identity.reviewedAt>Number(reservation.reserved_at)||identity.expiresAt<=Number(reservation.reserved_at))throw Error("Fee wallet journal mismatch");
 const binding=identity.binding;
 const observed=await reviewJournaledFeeReceipt({provider,binding,reservation,attempt,hashRecord,job});
 if(!["protocol_fee_receipt_observed","fee_receipt_reverted"].includes(observed.status)){await c.query("ROLLBACK");return {...base,status:observed.status};}
 const result=await persistReviewedFeeOutcome(c,{observed,reservation,attempt,job});
 if((await provider.getBlock(observed.blockNumber))?.hash!==observed.blockHash)throw Error("Canonical outcome changed");
 await c.query("COMMIT");return result;
 }catch{await c.query("ROLLBACK").catch(()=>{});return {...base,status:"fee_accounting_blocked"};}finally{c.release();}
}
