import {versionedSchemaActive} from "./protocol-fee-versioned-live-gate.mjs";
import {versionedBrowserConfigured} from "./protocol-fee-versioned-browser.mjs";
import {readVersionedJournalMetadata} from "./protocol-fee-versioned-scope.mjs";
// Owner-only read model for the exact fee recovery pilot. No mutation.
import {getAddress} from "ethers";
import {readFileSync} from "node:fs";
import {Contract,id} from "ethers";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false};
export async function readFeeRecoveryStatus({pool,provider,vault,sessionOwner,jobId,env=process.env}={}){
 if(jobId!==target.jobId)throw Error("Unavailable");
 const owner=getAddress(sessionOwner);
 const c=await pool.connect();
 try{
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL statement_timeout='5000ms'");
  if((await provider.getNetwork()).chainId!==4663n)throw Error("Unavailable");
  const {rows:[j]}=await c.query("SELECT payer_agent::text,status FROM nevo_robinhood.jobs WHERE id=$1",[jobId]);
  if(!j||j.payer_agent!==target.payerAgent||getAddress((await vault.agents(j.payer_agent)).owner)!==owner)throw Error("Unavailable");
  const tables=["protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes","protocol_fee_generation_authorizations","protocol_fee_generation_vouchers","protocol_fee_generation_attempts","protocol_fee_generation_hashes","protocol_fee_generation_outcomes"];
  const counts={};
  for(const t of tables){
   const {rows:[present]}=await c.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+t]);
   if(typeof present?.present!=="boolean")throw Error("Unavailable");
   if(!present.present){counts[t]=null;continue;}
   const {rows:[r]}=await c.query("SELECT count(*)::integer AS n FROM nevo_robinhood."+t+" WHERE job_id=$1",[jobId]);
   if(!Number.isSafeInteger(r?.n)||r.n<0||r.n>1)throw Error("Unavailable");
   counts[t]=r.n;
  }
  const router=new Contract(d.router,ROUTER_ABI,provider);
  const {rows:[versionedPresent]}=await c.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood.protocol_fee_authorization_versions"]);
  let lifecycle=null;
  if(versionedPresent?.present===true){
   lifecycle=await readVersionedJournalMetadata(c,jobId);
   // After schema activation, do not use the legacy expiry state to expose
   // any recovery prompt. This release is intentionally read-only.
  }
  const head=await provider.getBlock("latest");
  if(!head?.hash||!Number.isSafeInteger(head.timestamp))throw Error("Unavailable");
  const settled=await router.settled(id("VERION_JOB_V1:"+jobId),{blockTag:head.number});
  if(typeof settled!=="boolean"||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Unavailable");
  let state="review_required",paymentReceipt=null;
  if(settled||counts.protocol_fee_hashes||counts.protocol_fee_outcomes||counts.protocol_fee_generation_hashes||counts.protocol_fee_generation_outcomes)state="receipt_review_required";
  else if(counts.protocol_fee_attempts||counts.protocol_fee_generation_attempts)state="attempt_review_required";
  else if(counts.protocol_fee_generation_authorizations===1){
   const {rows:[p]}=await c.query("SELECT p.deadline FROM nevo_robinhood.protocol_fee_successor_proposals p JOIN nevo_robinhood.protocol_fee_generation_authorizations a USING(job_id) WHERE p.job_id=$1 AND p.proof_digest=a.proof_digest AND p.voucher_digest=a.voucher_digest",[jobId]);
   const deadline=Number(p?.deadline);
   if(!Number.isSafeInteger(deadline)||deadline<=0||![0,1].includes(counts.protocol_fee_generation_vouchers))throw Error("Unavailable");
   state=head.timestamp>=deadline?"successor_expired_review_required":counts.protocol_fee_generation_vouchers===1?"successor_voucher_recorded":"successor_authorization_recorded";
  }
  else if(counts.protocol_fee_generation_vouchers===1)state="review_required";
  else if(counts.protocol_fee_reservations===1&&counts.protocol_fee_attempts===0&&counts.protocol_fee_hashes===0&&counts.protocol_fee_outcomes===0){
   const {rows:[r]}=await c.query("SELECT deadline FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[jobId]);
   const deadline=Number(r?.deadline);
   if(Number.isSafeInteger(deadline)&&deadline>0&&head.timestamp>=deadline)state="expired_reservation_review_required";
  }
  if(lifecycle){
   if(lifecycle.schemaStatus==="versioned_schema_frozen"){
    if(!["receipt_review_required","attempt_review_required"].includes(state))state="versioned_schema_frozen";
   }else if(await versionedSchemaActive(c)){
    const {rows:[current]}=await c.query("SELECT generation,deadline FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[jobId]);
    if(!Number.isSafeInteger(current?.generation)||current.generation<2||!Number.isSafeInteger(Number(current.deadline)))throw Error("Unavailable");
    const {rows:[dispatch]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_versioned_attempts WHERE job_id=$1) AS attempt,EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_versioned_hashes WHERE job_id=$1) AS hash,EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_versioned_outcomes WHERE job_id=$1) AS outcome,EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=$1 AND generation=$2) AS voucher",[jobId,current.generation]);
    if(!dispatch||![dispatch.attempt,dispatch.hash,dispatch.outcome,dispatch.voucher].every(x=>typeof x==="boolean"))throw Error("Unavailable");
    lifecycle={schemaStatus:"versioned_schema_active",generation:current.generation};
    if(settled&&j.status==="completed"&&dispatch.attempt&&dispatch.hash&&dispatch.outcome){
     // A completed job or chain flag alone is not a verified payment.
     // Match the immutable outcome, hash journal, confirmed payment, fee
     // receipt link and treasury revenue within the same read-only snapshot.
     const {rows}=await c.query("SELECT o.tx_hash,o.block_number::text,o.block_hash,o.actual_network_fee_wei::text,l.reward_wei::text,l.fee_wei::text FROM nevo_robinhood.protocol_fee_versioned_outcomes o JOIN nevo_robinhood.protocol_fee_versioned_hashes h ON h.job_id=o.job_id AND h.generation=o.generation AND h.tx_hash=o.tx_hash JOIN nevo_robinhood.protocol_fee_versioned_attempts a ON a.job_id=o.job_id AND a.generation=o.generation AND a.envelope_digest=h.envelope_digest AND a.proof_digest=o.proof_digest JOIN nevo_robinhood.confirmed_job_payments p ON p.job_id=o.job_id AND p.tx_hash=o.tx_hash JOIN nevo_robinhood.protocol_fee_receipt_links l ON l.job_id=o.job_id AND l.tx_hash=o.tx_hash AND l.chain_id=4663 AND l.block_hash=o.block_hash AND l.event_index=o.event_index AND l.fee_wei=o.fee_wei JOIN nevo_robinhood.revenue_receipts v ON v.chain_id=l.chain_id AND v.tx_hash=l.tx_hash AND v.event_index=l.event_index AND v.amount_wei=l.fee_wei AND v.block_number=o.block_number AND v.source='platform_fee' WHERE o.job_id=$1 AND o.generation=$2 AND o.status='confirmed' AND l.reward_wei=$3 AND l.fee_wei=$4 AND o.actual_network_fee_wei>=0 AND o.actual_network_fee_wei<=a.maximum_network_fee_wei AND l.route_address=$5 AND l.route_code_hash=$6 AND v.treasury_address=$7 AND l.fee_payer_address=a.gas_wallet",[jobId,current.generation,target.rewardWei,target.feeWei,d.routeAddress.toLowerCase(),d.routeCodeHash,d.treasury.toLowerCase()]);
     const receipt=rows[0],height=Number(receipt?.block_number);
     if(rows.length===1&&/^0x[0-9a-f]{64}$/.test(receipt.tx_hash)&&/^0x[0-9a-f]{64}$/.test(receipt.block_hash)&&Number.isSafeInteger(height)&&height>0&&head.number-height+1>=12&&/^(0|[1-9][0-9]*)$/.test(receipt.actual_network_fee_wei)&&(await provider.getBlock(height))?.hash===receipt.block_hash&&(await provider.getBlock(head.number))?.hash===head.hash){
      paymentReceipt={txHash:receipt.tx_hash,blockNumber:height,rewardWei:receipt.reward_wei,feeWei:receipt.fee_wei,actualNetworkFeeWei:receipt.actual_network_fee_wei};
     }
    }
    if(paymentReceipt)state="payment_confirmed";
    else if(settled||dispatch.hash||dispatch.outcome||state==="receipt_review_required")state="receipt_review_required";
    else if(dispatch.attempt||state==="attempt_review_required")state="attempt_review_required";
    else if(head.timestamp>=Number(current.deadline))state=versionedBrowserConfigured(env)?"versioned_renewal_review":current.generation>=3?"successor_expired_review_required":"versioned_reconciliation_required";
    else if(current.generation>=3&&!versionedBrowserConfigured(env))state="versioned_payment_paused";
    else state=dispatch.voucher?"successor_voucher_recorded":"successor_authorization_recorded";
   }else if(!["receipt_review_required","attempt_review_required"].includes(state))state="versioned_reconciliation_required";
  }
  // A status is not an expiry proof, release or execution permission.
  return {...closed,jobId,mode:"read_only_fee_recovery",state,onChainSettled:settled,jobStatus:j.status,...(paymentReceipt?{paymentConfirmed:true,accountingRecorded:true,receipt:paymentReceipt}:{}),...(lifecycle?{lifecycleSchema:lifecycle.schemaStatus,authorizationGeneration:lifecycle.generation,authorizationAvailable:false}:{})};
 }finally{await c.query("ROLLBACK").catch(()=>{});c.release();}
}
