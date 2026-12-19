import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,Interface,id} from "ethers";
import {readFileSync} from "node:fs";
import {readFeeRecoveryStatus} from "./protocol-fee-recovery-status.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const abi=new Interface(ROUTER_ABI),owner=Wallet.createRandom().address;
function fixture({settled=false,attempt=0,hash=0,chainId=4663n,wrongOwner=false,successor=false,voucher=0,successorDeadline=1500,versioned=false,active=false,currentGeneration=3,currentDeadline=1500,jobStatus="pending",receiptRows=[],canonicalReceipt=true,dispatch={attempt:false,hash:false,outcome:false,voucher:true}}={}){
 const queries=[],block={number:200,timestamp:1400,hash:"0x"+"ab".repeat(32)};
 const client={query:async(sql,args)=>{
  queries.push(sql);
  if(sql.startsWith("SELECT payer_agent"))return {rows:[{payer_agent:t.payerAgent,status:jobStatus}]};
  if(sql.startsWith("SELECT to_regclass"))return {rows:[{present:args[0].includes("authorization_versions")?versioned:successor||!args[0].includes("generation_")}]};
  if(sql.startsWith("SELECT r.relname")&&sql.includes("a00_versioned_exact_job"))return {rows:["protocol_fee_authorization_versions","protocol_fee_versioned_vouchers","protocol_fee_versioned_attempts","protocol_fee_versioned_hashes","protocol_fee_versioned_outcomes"].map(name=>({name,frozen:!active,scoped:active}))};
  if(sql.startsWith("SELECT r.relname"))return {rows:["protocol_fee_authorization_versions","protocol_fee_versioned_vouchers","protocol_fee_versioned_attempts","protocol_fee_versioned_hashes","protocol_fee_versioned_outcomes","protocol_fee_authorization_history","protocol_fee_current_authorization"].map((name,i)=>({name,kind:i<5?"r":"v",frozen:!active&&i<5}))};
  if(sql.startsWith("SELECT o.tx_hash,o.block_number"))return {rows:receiptRows};
  if(sql.includes("AS attempt,EXISTS"))return {rows:[dispatch]};
  if(sql.startsWith("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_"))return {rows:[{populated:false}]};
  if(sql.startsWith("SELECT generation,deadline"))return {rows:[{generation:active?currentGeneration:2,deadline:active?String(currentDeadline):"1300",epoch:"5"}]};
  if(sql.startsWith("SELECT count"))return {rows:[{n:sql.endsWith("protocol_fee_reservations WHERE job_id=$1")?1:sql.endsWith("protocol_fee_attempts WHERE job_id=$1")?attempt:sql.endsWith("protocol_fee_hashes WHERE job_id=$1")?hash:sql.endsWith("protocol_fee_generation_authorizations WHERE job_id=$1")&&successor?1:sql.endsWith("protocol_fee_generation_vouchers WHERE job_id=$1")?voucher:0}]};
  if(sql.startsWith("SELECT p.deadline"))return {rows:[{deadline:String(successorDeadline)}]};
  if(sql.startsWith("SELECT deadline"))return {rows:[{deadline:"1300"}]};
  return {rows:[]};
 },release(){}};
 const pool={connect:async()=>client};
 const provider={getNetwork:async()=>({chainId}),getBlock:async n=>n===100?{number:100,hash:"0x"+(canonicalReceipt?"cd":"ef").repeat(32)}:block,call:async(tx)=>{assert.equal(tx.data,abi.encodeFunctionData("settled",[id("VERION_JOB_V1:"+t.jobId)]));return abi.encodeFunctionResult("settled",[settled]);}};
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

test("frozen versioned lifecycle is visible to the owner without showing an authorization prompt",async()=>{
 const r=await readFeeRecoveryStatus(fixture({successor:true,versioned:true,voucher:1,successorDeadline:1300}).args);
 assert.equal(r.state,"versioned_schema_frozen");assert.equal(r.lifecycleSchema,"versioned_schema_frozen");assert.equal(r.authorizationGeneration,2);assert.equal(r.authorizationAvailable,false);assert.equal(r.paymentAuthorized,false);assert.equal(r.broadcast,false);
 const conflict=await readFeeRecoveryStatus(fixture({successor:true,versioned:true,hash:1}).args);assert.equal(conflict.state,"receipt_review_required");
});

test("active versioned lifecycle reports paused and expired authorization rather than renewal after quarantine",async()=>{
 for(const [extra,state] of [[{},"versioned_payment_paused"],[{currentDeadline:1300},"successor_expired_review_required"],[{dispatch:{attempt:true,hash:false,outcome:false,voucher:true}},"attempt_review_required"],[{dispatch:{attempt:true,hash:true,outcome:false,voucher:true}},"receipt_review_required"]]){
 const r=await readFeeRecoveryStatus({...fixture({successor:true,versioned:true,active:true,...extra}).args,env:{}});assert.equal(r.state,state);assert.equal(r.authorizationGeneration,3);assert.equal(r.retryAllowed,false);assert.equal(r.authorizationAvailable,false);
 }
});

test("confirmed versioned payment requires canonical receipt, completed job and matched accounting; no new authorization",async()=>{
 const receipt={tx_hash:"0x"+"12".repeat(32),block_number:"100",block_hash:"0x"+"cd".repeat(32),actual_network_fee_wei:"1000",reward_wei:t.rewardWei,fee_wei:t.feeWei};
 const options={settled:true,successor:true,versioned:true,active:true,currentGeneration:5,jobStatus:"completed",dispatch:{attempt:true,hash:true,outcome:true,voucher:true},receiptRows:[receipt]};
 const f=fixture(options),r=await readFeeRecoveryStatus(f.args);
 assert.equal(r.state,"payment_confirmed");assert.equal(r.paymentConfirmed,true);assert.equal(r.accountingRecorded,true);
 assert.deepEqual(r.receipt,{txHash:receipt.tx_hash,blockNumber:100,rewardWei:t.rewardWei,feeWei:t.feeWei,actualNetworkFeeWei:"1000"});
 assert.equal(r.authorizationAvailable,false);assert.equal(r.broadcast,false);assert.equal(r.retryAllowed,false);
 assert.ok(!f.queries.some(s=>/^(INSERT|UPDATE|DELETE)/.test(s)));
 for(const patch of [{settled:false},{jobStatus:"pending"},{receiptRows:[]},{canonicalReceipt:false},{receiptRows:[receipt,receipt]},{dispatch:{attempt:true,hash:true,outcome:false,voucher:true}}]){
  const x=await readFeeRecoveryStatus(fixture({...options,...patch}).args);
  assert.equal(x.state,"receipt_review_required");assert.equal(x.paymentConfirmed,undefined);assert.equal(x.authorizationAvailable,false);
 }
});
