import test from "node:test";
import assert from "node:assert/strict";
import {researchPaymentEnabled,researchApprovalMessage,RESEARCH_PAYMENT_TYPES,validateResearchGas} from "./research-settlement-pilot.mjs";
const job={id:"93d1c367-0334-4110-927c-67c1a5df6551",payer_agent:"1",worker_agent:"2",reward_wei:"10",task:{type:"abi_codec_development"},result:{digest:"a".repeat(64)}};
const env={RESEARCH_MANUAL_SETTLEMENT_ENABLED:"true",SETTLEMENT_EXECUTION_ENABLED:"true",SETTLEMENT_POLICY_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",DEVELOPMENT_PILOT_ENABLED:"true",RESEARCH_PAYMENT_JOB_ID:job.id,RESEARCH_MAX_REWARD_WEI:"10",RESEARCH_MAX_GAS_WEI:"100"};
test("research payment admission fails closed and is limited to one job",()=>{
 assert.equal(RESEARCH_PAYMENT_TYPES.length,9);
 assert.equal(researchPaymentEnabled(job,{}),false);
 assert.equal(researchPaymentEnabled(job,env),true);
 for(const patch of [{SETTLEMENT_PAUSED:"true"},{RESEARCH_PAYMENT_JOB_ID:""},{RESEARCH_MAX_REWARD_WEI:"9"},{DEVELOPMENT_PILOT_ENABLED:"false"},{RESEARCH_MAX_GAS_WEI:"0"}])assert.equal(researchPaymentEnabled(job,{...env,...patch}),false);
 assert.equal(researchPaymentEnabled({...job,id:"93d1c367-0334-4110-927c-67c1a5df6552"},env),false);
});
test("approval binds job, task, reward and digest",()=>{
 const original=researchApprovalMessage(job);
 for(const patch of [{reward_wei:"11"},{worker_agent:"3"},{task:{type:"token_supply_report"}},{result:{digest:"b".repeat(64)}}])assert.notEqual(researchApprovalMessage({...job,...patch}),original);
 assert.throws(()=>researchApprovalMessage({...job,worker_agent:"1"}));
});
test("gas cap rejects excess cost",async()=>{
 const provider={getBalance:async()=>1000n};
 await validateResearchGas({provider,operator:"test",tx:{gasLimit:10n,gasPrice:10n},env});
 await assert.rejects(validateResearchGas({provider,operator:"test",tx:{gasLimit:11n,gasPrice:10n},env}),/budget/);
});
