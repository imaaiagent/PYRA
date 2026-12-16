import {getAddress} from "ethers";
import {inspectProtocolFeeReceipt} from "./protocol-fee-receipt.mjs";
import {protocolFeePolicy} from "./protocol-fee-quote.mjs";
const base={paymentAuthorized:false,broadcast:false,collectionEnabled:false,accountingUpdated:false};
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const lower=x=>getAddress(x).toLowerCase();
// Internal, post-settlement accounting only. No public endpoint and no worker
// invocation. Exact review inputs must come from a durable authorization
// journal once the paid-route execution path is integrated.
// The existing confirmed payment ledger is authoritative for job ID and tx.
export async function recordVerifiedProtocolFee({pool,provider,review,env=process.env}){
 if(env.VERION_PROTOCOL_REVENUE_ACCOUNTING_ENABLED!=="true"||env.VERION_PROTOCOL_REVENUE_ACCOUNTING_ACK!=="confirmed-fee-receipt-only-v1"||env.SETTLEMENT_PAUSED!=="true"||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||!protocolFeePolicy(env).treasuryConfigured||!uuid(review?.jobId)||review.jobId!==env.VERION_PROTOCOL_REVENUE_JOB_ID||!hash(review.txHash)||review.txHash!==env.VERION_PROTOCOL_REVENUE_TX_HASH)return {...base,status:"disabled"};
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[job]}=await c.query("SELECT j.id,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.result->>'digest' AS result_digest,j.status FROM nevo_robinhood.jobs j WHERE j.id=$1 FOR UPDATE",[review.jobId]);
 const {rows:payments}=await c.query("SELECT tx_hash FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1",[review.jobId]);
 if(!job||job.status!=="completed"||payments.length!==1||payments[0].tx_hash!==review.txHash)throw Error("Confirmed job payment required");
 const r=await inspectProtocolFeeReceipt({provider,job,txHash:review.txHash,epoch:review.epoch,deadline:review.deadline,signature:review.signature,feePayerAddress:review.feePayerAddress,verifierAddress:review.verifierAddress,routeAddress:env.VERION_PROTOCOL_FEE_ROUTE_ADDRESS,routeCodeHash:env.VERION_PROTOCOL_FEE_ROUTE_CODE_HASH,routerAddress:env.ROUTER_ADDRESS,routerCodeHash:env.ROUTER_CODE_HASH,vaultAddress:env.ROBINHOOD_VAULT_ADDRESS});
 if(r.status!=="protocol_fee_receipt_observed"){await c.query("ROLLBACK");return {...base,status:r.status};}
 const link=[r.jobId,r.chainId,r.txHash,r.eventIndex,r.blockHash,lower(env.VERION_PROTOCOL_FEE_ROUTE_ADDRESS),env.VERION_PROTOCOL_FEE_ROUTE_CODE_HASH,lower(r.feePayerAddress),r.rewardWei,r.amountWei];
 const receipt=[r.chainId,r.txHash,r.eventIndex,r.source,lower(r.treasuryAddress),r.amountWei,r.blockNumber];
 const {rows:[old]}=await c.query("SELECT job_id,chain_id,tx_hash,event_index,block_hash,route_address,route_code_hash,fee_payer_address,reward_wei::text,fee_wei::text FROM nevo_robinhood.protocol_fee_receipt_links WHERE job_id=$1",[r.jobId]);
 const {rows:[existing]}=await c.query("SELECT chain_id,tx_hash,event_index,source,treasury_address,amount_wei::text,block_number::text FROM nevo_robinhood.revenue_receipts WHERE chain_id=$1 AND tx_hash=$2 AND event_index=$3",receipt.slice(0,3));
 const same=(row,values,keys)=>keys.every((k,i)=>String(row[k])===String(values[i]));
 if(existing&&!same(existing,receipt,["chain_id","tx_hash","event_index","source","treasury_address","amount_wei","block_number"]))throw Error("Revenue receipt drift");
 if(old){
 if(!existing||!same(old,link,["job_id","chain_id","tx_hash","event_index","block_hash","route_address","route_code_hash","fee_payer_address","reward_wei","fee_wei"]))throw Error("Revenue link drift");
 }else{
 if(!existing)await c.query("INSERT INTO nevo_robinhood.revenue_receipts(chain_id,tx_hash,event_index,source,treasury_address,amount_wei,block_number) VALUES($1,$2,$3,$4,$5,$6,$7)",receipt);
 await c.query("INSERT INTO nevo_robinhood.protocol_fee_receipt_links(job_id,chain_id,tx_hash,event_index,block_hash,route_address,route_code_hash,fee_payer_address,reward_wei,fee_wei) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",link);
 }
 if((await provider.getBlock(r.blockNumber))?.hash!==r.blockHash)throw Error("Revenue receipt reorg");
 await c.query("COMMIT");return {...base,status:old?"protocol_revenue_already_recorded":"protocol_revenue_recorded",accountingUpdated:!old,jobId:r.jobId,txHash:r.txHash,amountWei:r.amountWei};
 }catch{await c.query("ROLLBACK").catch(()=>{});return {...base,status:"protocol_revenue_accounting_blocked"};}finally{c.release();}
}
