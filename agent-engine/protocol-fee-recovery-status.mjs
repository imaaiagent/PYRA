// Owner-only read model for the exact fee recovery pilot. No mutation.
import {getAddress} from "ethers";
import {readFileSync} from "node:fs";
import {Contract,id} from "ethers";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false};
export async function readFeeRecoveryStatus({pool,provider,vault,sessionOwner,jobId}={}){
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
  const head=await provider.getBlock("latest");
  if(!head?.hash||!Number.isSafeInteger(head.timestamp))throw Error("Unavailable");
  const settled=await router.settled(id("VERION_JOB_V1:"+jobId),{blockTag:head.number});
  if(typeof settled!=="boolean"||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Unavailable");
  let state="review_required";
  if(settled||counts.protocol_fee_hashes||counts.protocol_fee_outcomes||counts.protocol_fee_generation_hashes||counts.protocol_fee_generation_outcomes)state="receipt_review_required";
  else if(counts.protocol_fee_attempts||counts.protocol_fee_generation_attempts)state="attempt_review_required";
  else if(counts.protocol_fee_reservations===1&&counts.protocol_fee_attempts===0&&counts.protocol_fee_hashes===0&&counts.protocol_fee_outcomes===0){
   const {rows:[r]}=await c.query("SELECT deadline FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[jobId]);
   const deadline=Number(r?.deadline);
   if(Number.isSafeInteger(deadline)&&deadline>0&&head.timestamp>=deadline)state="expired_reservation_review_required";
  }
  // A status is not an expiry proof, release or execution permission.
  return {...closed,jobId,mode:"read_only_fee_recovery",state,onChainSettled:settled,jobStatus:j.status};
 }finally{await c.query("ROLLBACK").catch(()=>{});c.release();}
}
