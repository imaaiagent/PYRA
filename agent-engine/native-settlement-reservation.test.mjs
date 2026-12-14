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
 const client={query:async(sql)=>{calls.push(sql);if(sql.includes("SELECT id,payer_agent"))return {rows:[{id:approval.jobId,payer_agent:"2",status:"pending"}]};if(sql.includes("count(*)"))return {rows:[state]};if(sql.startsWith("INSERT"))return {rowCount:state.insert};return {};},release:()=>{}};
 const args={pool:{connect:async()=>client},provider:{},vault:{agents:async()=>({owner:owner.address,operator})},vaultAddress,sessionOwner:owner.address,approval,signature,env:{NATIVE_SETTLEMENT_RESERVATION_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot"},clock:()=>now,preview:async()=>({...approval,checksPassed:true,evidenceVerified:true,confirmations:12,paymentAuthorized:false,paymentExecutionEnabled:false})};
 return {args,calls,state};
}
test("reservation stores consent only",async()=>{const f=await fixture();const r=await reserveNativeApproval(f.args);assert.equal(r.reserved,true);assert.equal(r.paymentAuthorized,false);assert.ok(f.calls.includes("COMMIT"));assert.equal(f.calls.filter(x=>x.startsWith("INSERT")).length,1);assert.ok(!f.calls.some(x=>/^UPDATE |^INSERT INTO nevo_robinhood.payment_intents/.test(x)));});
test("duplicate reservation rolls back",async()=>{const f=await fixture();f.state.insert=0;await assert.rejects(reserveNativeApproval(f.args),/already reserved/);assert.ok(f.calls.includes("ROLLBACK"));});
test("budget exhausted",async()=>{const f=await fixture();f.state.count=3;await assert.rejects(reserveNativeApproval(f.args),/budget exceeded/);assert.ok(!f.calls.some(x=>x.startsWith("INSERT")));});
test("disabled by default",async()=>{const f=await fixture();delete f.args.env.NATIVE_SETTLEMENT_RESERVATION_ENABLED;await assert.rejects(reserveNativeApproval(f.args),/disabled/);assert.equal(f.calls.length,0);});
test("session mismatch",async()=>{const f=await fixture();f.args.sessionOwner=f.args.approval.operator;await assert.rejects(reserveNativeApproval(f.args),/Session owner mismatch/);assert.equal(f.calls.length,0);});

test("renewal only replaces expired exact-job consent without a payment intent",async()=>{const f=await fixture();await reserveNativeApproval(f.args);const sql=f.calls.find(x=>x.startsWith("INSERT"));assert.match(sql,/expires_at<=now\(\)/);assert.match(sql,/result_digest=EXCLUDED.result_digest/);assert.match(sql,/reward_wei=EXCLUDED.reward_wei/);assert.match(sql,/NOT EXISTS\(SELECT 1 FROM nevo_robinhood.payment_intents/);});
