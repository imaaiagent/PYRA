import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,Interface,id} from "ethers";
import {readFileSync} from "node:fs";
import {readFeeRecoveryStatus} from "./protocol-fee-recovery-status.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const abi=new Interface(ROUTER_ABI),owner=Wallet.createRandom().address;
function fixture({settled=false,attempt=0,hash=0,chainId=4663n,wrongOwner=false,successor=false,voucher=0,successorDeadline=1500}={}){
 const queries=[],block={number:200,timestamp:1400,hash:"0x"+"ab".repeat(32)};
 const client={query:async(sql,args)=>{
  queries.push(sql);
  if(sql.startsWith("SELECT payer_agent"))return {rows:[{payer_agent:t.payerAgent,status:"pending"}]};
  if(sql.startsWith("SELECT to_regclass"))return {rows:[{present:successor||!args[0].includes("generation_")}]};
  if(sql.startsWith("SELECT count"))return {rows:[{n:sql.endsWith("protocol_fee_reservations WHERE job_id=$1")?1:sql.endsWith("protocol_fee_attempts WHERE job_id=$1")?attempt:sql.endsWith("protocol_fee_hashes WHERE job_id=$1")?hash:sql.endsWith("protocol_fee_generation_authorizations WHERE job_id=$1")&&successor?1:sql.endsWith("protocol_fee_generation_vouchers WHERE job_id=$1")?voucher:0}]};
  if(sql.startsWith("SELECT p.deadline"))return {rows:[{deadline:String(successorDeadline)}]};
  if(sql.startsWith("SELECT deadline"))return {rows:[{deadline:"1300"}]};
  return {rows:[]};
 },release(){}};
 const pool={connect:async()=>client};
 const provider={getNetwork:async()=>({chainId}),getBlock:async()=>block,call:async(tx)=>{assert.equal(tx.data,abi.encodeFunctionData("settled",[id("VERION_JOB_V1:"+t.jobId)]));return abi.encodeFunctionResult("settled",[settled]);}};
 const vault={agents:async()=>({owner:wrongOwner?Wallet.createRandom().address:owner})};
 return {args:{pool,provider,vault,sessionOwner:owner,jobId:t.jobId},queries};
}
test("owner recovery status is read-only and reports expiry without release authority",async()=>{
 const f=fixture(),r=await readFeeRecoveryStatus(f.args);
 assert.equal(r.state,"expired_reservation_review_required");assert.equal(r.onChainSettled,false);
 for(const k of ["paymentAuthorized","broadcast","retryAllowed","recoveryAuthorized"])assert.equal(r[k],false);
 assert.equal(f.queries[0],"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 assert.equal(f.queries.at(-1),"ROLLBACK");
 assert.ok(!f.queries.some(s=>/^(INSERT|UPDATE|DELETE)/.test(s)));
 for(const k of ["signature","package","proofDigest","voucherDigest"])assert.equal(Object.hasOwn(r,k),false);
});
test("owner recovery status prioritizes transaction evidence and denies unrelated owners or jobs",async()=>{
 for(const [options,state] of [[{attempt:1},"attempt_review_required"],[{hash:1},"receipt_review_required"],[{settled:true},"receipt_review_required"]])assert.equal((await readFeeRecoveryStatus(fixture(options).args)).state,state);
 for(const options of [{wrongOwner:true},{chainId:1n}])await assert.rejects(()=>readFeeRecoveryStatus(fixture(options).args),/Unavailable/);
 await assert.rejects(()=>readFeeRecoveryStatus({...fixture().args,jobId:"unrelated"}),/Unavailable/);
});

test("successor status takes precedence over legacy expiry and cannot grant retry",async()=>{
 for(const [options,state] of [[{successor:true},"successor_authorization_recorded"],[{successor:true,voucher:1},"successor_voucher_recorded"],[{successor:true,voucher:1,successorDeadline:1300},"successor_expired_review_required"],[{successor:true,hash:1},"receipt_review_required"],[{successor:true,attempt:1},"attempt_review_required"]]){
  const r=await readFeeRecoveryStatus(fixture(options).args);assert.equal(r.state,state);assert.equal(r.retryAllowed,false);assert.equal(r.paymentAuthorized,false);
 }
});
