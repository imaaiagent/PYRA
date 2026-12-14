import test from "node:test";
import assert from "node:assert/strict";
import {previewNativeSettlement} from "./native-settlement-preview.mjs";
const owner="0x843d5b7c70671c0031023ed491990f758ecc5e8f",operator="0x1111111111111111111111111111111111111111",id="12345678-1234-4234-8234-123456789abc",digest="abc";
function fixture(){
 const j={id,payer_agent:"2",worker_agent:"1",reward_wei:"10000000000000",status:"pending",matched:true,task:{type:"chain_snapshot"},task_type:"chain_snapshot",result_digest:digest,result:{digest,paymentAuthorized:false,result:{blockNumber:100}},evidence:{state:"evidence_verified",taskType:"chain_snapshot",resultDigest:digest,paymentAuthorized:false}};
 const a={owner,operator,balance:100000000000000n,maxPayment:10000000000000n,dailyLimit:30000000000000n,spent:0n,day:1n};
 const usage={paid:0,total:"0"},head={number:112,timestamp:86401};
 const queries=[];
 const args={jobId:id,sessionOwner:owner,env:{EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner},pool:{query:async(sql)=>{queries.push(sql);assert.match(sql,/^SELECT /);return {rows:[sql.includes("count(*)")?usage:j]};}},provider:{getNetwork:async()=>({chainId:4663n}),getBlock:async()=>head},vault:{agents:async()=>a},verify:async()=>({state:"evidence_verified",resultDigest:digest,paymentAuthorized:false})};
 return {args,j,a,usage,head,queries};
}
test("valid native preflight never authorizes payment or writes",async()=>{const f=fixture();const r=await previewNativeSettlement(f.args);assert.equal(r.checksPassed,true);assert.equal(r.paymentAuthorized,false);assert.equal(r.paymentExecutionEnabled,false);assert.equal(f.queries.length,2);});
for(const [name,change,blocker] of [
 ["duplicate intent",f=>f.j.payment_status="confirmed","job_not_unpaid_pending"],
 ["market mismatch",f=>f.j.matched=false,"participants_or_market_binding"],
 ["digest mismatch",f=>f.j.result_digest="different","native_evidence_required"],
 ["insufficient confirmations",f=>f.head.number=109,"evidence_or_confirmations"],
 ["operator equals owner",f=>f.a.operator=owner,"dedicated_operator_required"],
 ["daily spend",f=>f.a.spent=30000000000000n,"daily_budget"],
 ["daily count",f=>f.usage.paid=3,"database_daily_budget"],
 ["insufficient balance",f=>f.a.balance=0n,"insufficient_vault_balance"],
 ["max payment",f=>f.a.maxPayment=0n,"onchain_max_payment"]
])test(name,async()=>{const f=fixture();change(f);const r=await previewNativeSettlement(f.args);assert.equal(r.checksPassed,false);assert.ok(r.blockers.includes(blocker));assert.equal(r.paymentAuthorized,false);});
test("non-owner cannot inspect payer job",async()=>{const f=fixture();f.a.owner=operator;await assert.rejects(previewNativeSettlement(f.args),/Payer owner required/);});
test("wrong chain rejected",async()=>{const f=fixture();f.args.provider.getNetwork=async()=>({chainId:1n});await assert.rejects(previewNativeSettlement(f.args),/Invalid job or chain/);});
