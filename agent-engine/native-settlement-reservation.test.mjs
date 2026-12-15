import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {nativeApprovalMessage} from "./native-settlement-approval.mjs";
import {reserveNativeApproval} from "./native-settlement-reservation.mjs";
async function fixture(){
 const owner=Wallet.createRandom(),operator=Wallet.createRandom().address,vaultAddress=Wallet.createRandom().address,now=1800000000;
 const approval={jobId:"12345678-1234-4234-8234-123456789abc",payerAgent:"2",workerAgent:"1",rewardWei:"10000000000000",resultDigest:"a".repeat(64),validUntil:now+600,owner:owner.address,operator,vault:vaultAddress};
 const signature=await owner.signMessage(nativeApprovalMessage(approval));
 const calls=[],state={count:0,total:"0",insert:1};
 const client={query:async(sql)=>{calls.push(sql);if(sql.includes("SELECT id,payer_agent"))return {rows:[{id:approval.jobId,payer_agent:"2",status:"pending"}]};if(sql.startsWith("SELECT a.*,r.approval"))return {rows:state.local?[state.local]:[]};if(sql.includes("count(*)"))return {rows:[state]};if(sql.startsWith("INSERT"))return {rowCount:state.insert};if(sql.startsWith("UPDATE nevo_robinhood.local_settlement_attempts"))return {rowCount:state.recoveryUpdate??1};return {};},release:()=>{}};
 const args={pool:{connect:async()=>client},provider:{},vault:{agents:async()=>({owner:owner.address,operator})},vaultAddress,sessionOwner:owner.address,approval,signature,env:{NATIVE_SETTLEMENT_RESERVATION_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot"},clock:()=>now,preview:async()=>({...approval,checksPassed:true,evidenceVerified:true,confirmations:12,paymentAuthorized:false,paymentExecutionEnabled:false})};
 return {args,calls,state};
}
test("reservation stores consent only",async()=>{const f=await fixture();const r=await reserveNativeApproval(f.args);assert.equal(r.reserved,true);assert.equal(r.paymentAuthorized,false);assert.ok(f.calls.includes("COMMIT"));assert.equal(f.calls.filter(x=>x.startsWith("INSERT")).length,1);assert.ok(!f.calls.some(x=>/^UPDATE |^INSERT INTO nevo_robinhood.payment_intents/.test(x)));});
test("duplicate reservation rolls back",async()=>{const f=await fixture();f.state.insert=0;await assert.rejects(reserveNativeApproval(f.args),/already reserved/);assert.ok(f.calls.includes("ROLLBACK"));});
test("budget exhausted",async()=>{const f=await fixture();f.state.count=3;await assert.rejects(reserveNativeApproval(f.args),/budget exceeded/);assert.ok(!f.calls.some(x=>x.startsWith("INSERT")));});
test("disabled by default",async()=>{const f=await fixture();delete f.args.env.NATIVE_SETTLEMENT_RESERVATION_ENABLED;await assert.rejects(reserveNativeApproval(f.args),/disabled/);assert.equal(f.calls.length,0);});
test("session mismatch",async()=>{const f=await fixture();f.args.sessionOwner=f.args.approval.operator;await assert.rejects(reserveNativeApproval(f.args),/Session owner mismatch/);assert.equal(f.calls.length,0);});

test("renewal only replaces expired exact-job consent without a payment intent",async()=>{const f=await fixture();await reserveNativeApproval(f.args);const sql=f.calls.find(x=>x.startsWith("INSERT"));assert.match(sql,/expires_at<=now\(\)/);assert.match(sql,/result_digest=EXCLUDED.result_digest/);assert.match(sql,/reward_wei=EXCLUDED.reward_wei/);assert.match(sql,/NOT EXISTS\(SELECT 1 FROM nevo_robinhood.payment_intents/);});

async function renewalFixture(){
 const f=await fixture(),a=f.args.approval;
 f.state.local={prior_approval:{...a,validUntil:f.args.clock()-1},expired:true,state:"prepared",tx_hash:null,operator_address:a.operator.toLowerCase(),nonce:"0"};
 Object.assign(f.args.env,{LOCAL_SETTLEMENT_PILOT_ENABLED:"true",LOCAL_SETTLEMENT_TEST_JOB_ID:a.jobId,ROBINHOOD_SETTLEMENT_RELEASE:"false",NATIVE_SETTLEMENT_EXECUTION_ENABLED:"false"});
 f.args.provider.getTransactionCount=async()=>0;
 return f;
}
test("renewal retains prepared nonce and exact job",async()=>{const f=await renewalFixture();assert.equal((await reserveNativeApproval(f.args)).reserved,true);assert.ok(f.calls.includes("COMMIT"));assert.ok(!f.calls.some(x=>x.startsWith("DELETE")));});
test("renewal rejects consumed nonce",async()=>{const f=await renewalFixture();f.args.provider.getTransactionCount=async()=>1;await assert.rejects(reserveNativeApproval(f.args),/nonce changed/);assert.ok(f.calls.includes("ROLLBACK"));});
test("renewal rejects pending nonce",async()=>{const f=await renewalFixture();f.args.provider.getTransactionCount=async(_,tag)=>tag==="pending"?1:0;await assert.rejects(reserveNativeApproval(f.args),/nonce changed/);});
test("renewal rejects submitted attempt",async()=>{const f=await renewalFixture();f.state.local.state="submitted";await assert.rejects(reserveNativeApproval(f.args),/renewal rejected/);});
test("renewal rejects changed job binding",async()=>{const f=await renewalFixture();f.state.local.prior_approval.rewardWei="1";await assert.rejects(reserveNativeApproval(f.args),/renewal rejected/);});
test("renewal rejects disabled pilot",async()=>{const f=await renewalFixture();f.args.env.LOCAL_SETTLEMENT_PILOT_ENABLED="false";await assert.rejects(reserveNativeApproval(f.args),/renewal rejected/);});

const missingHash="0x"+"ab".repeat(32);
test("explicit recovery checks existing hash and retains reserved nonce",async()=>{const f=await renewalFixture();f.args.recoveryHash=missingHash;f.args.provider.getTransaction=async h=>{assert.equal(h,missingHash);return null;};f.args.provider.getTransactionReceipt=async h=>{assert.equal(h,missingHash);return null;};const r=await reserveNativeApproval(f.args);assert.equal(r.reserved,true);assert.equal(r.paymentAuthorized,false);assert.ok(!f.calls.some(x=>x.startsWith("DELETE")));});
test("explicit recovery rejects visible original transaction or receipt",async()=>{for(const field of ["getTransaction","getTransactionReceipt"]){const f=await renewalFixture();f.args.recoveryHash=missingHash;f.args.provider.getTransaction=async()=>null;f.args.provider.getTransactionReceipt=async()=>null;f.args.provider[field]=async()=>({hash:missingHash});await assert.rejects(reserveNativeApproval(f.args),/Existing transaction found/);assert.ok(f.calls.includes("ROLLBACK"));}});
test("explicit recovery rejects invalid hash or unprepared job",async()=>{const f=await renewalFixture();f.args.recoveryHash="bad";await assert.rejects(reserveNativeApproval(f.args),/Invalid recovery hash/);const g=await fixture();g.args.recoveryHash=missingHash;await assert.rejects(reserveNativeApproval(g.args),/Invalid recovery hash/);});

test("explicit recovery persists original hash under the reservation lock",async()=>{const f=await renewalFixture();f.args.recoveryHash=missingHash;f.args.provider.getTransaction=async()=>null;f.args.provider.getTransactionReceipt=async()=>null;await reserveNativeApproval(f.args);assert.ok(f.calls.some(x=>x.startsWith("UPDATE nevo_robinhood.local_settlement_attempts SET recovery_hash")));assert.ok(f.calls.indexOf("COMMIT")>f.calls.findIndex(x=>x.startsWith("UPDATE nevo_robinhood.local_settlement_attempts")));});
test("second explicit recovery is refused",async()=>{const f=await renewalFixture();f.state.local.recovery_hash=missingHash;f.args.recoveryHash=missingHash;await assert.rejects(reserveNativeApproval(f.args),/Recovery already recorded/);assert.ok(f.calls.includes("ROLLBACK"));});
test("recovery hash write conflict rolls back consent",async()=>{const f=await renewalFixture();f.state.recoveryUpdate=0;f.args.recoveryHash=missingHash;f.args.provider.getTransaction=async()=>null;f.args.provider.getTransactionReceipt=async()=>null;await assert.rejects(reserveNativeApproval(f.args),/Recovery already recorded/);assert.ok(f.calls.includes("ROLLBACK"));});
