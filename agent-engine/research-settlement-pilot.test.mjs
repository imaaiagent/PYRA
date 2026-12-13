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

import {Wallet} from "ethers";
import {executeDevelopmentTask} from "./abi-codec-development.mjs";
import {validateResearchApproval} from "./research-settlement-pilot.mjs";
import {approveJob} from "./job-api.mjs";
test("real deterministic artifact and payer signature required before approval, tampering and missing evidence denied",async()=>{
 const owner=Wallet.createRandom(),worker=Wallet.createRandom(),operator=Wallet.createRandom();
 const task={type:"abi_codec_development",functions:[{name:"totalSupply",inputs:[],outputs:["uint256"],mutability:"view"}]};
 const result=await executeDevelopmentTask(task);
 const candidate={...job,task,result,status:"pending"};
 const cfg={...env,EXTERNAL_AGENT_PILOT_OWNERS:[owner.address,worker.address].join(",")};
 const payer={owner:owner.address,operator:operator.address,balance:100n,maxPayment:20n};
 const vault={agents:async id=>String(id)==="1"?payer:{owner:worker.address}};
 const provider={getNetwork:async()=>({chainId:4663n})};
 const record={external:false,task_type:task.type,result_digest:result.digest,evidence:{state:"evidence_verified",taskType:task.type,resultDigest:result.digest,paymentAuthorized:false}};
 const signature=await owner.signMessage(researchApprovalMessage(candidate));
 let evidence=record,current=candidate,approved=0,rolledBack=0;
 const client={query:async(sql,args)=>{if(sql.startsWith("SELECT * FROM nevo_robinhood.jobs"))return {rows:[current]};if(sql.startsWith("SELECT ne.*"))return {rows:evidence?[evidence]:[]};if(sql.startsWith("UPDATE nevo_robinhood.jobs")){approved++;assert.equal(args[1],signature);return {rowCount:1};}if(sql==="ROLLBACK")rolledBack++;return {};},release(){}};
 const pool={connect:async()=>client};
 const args={client,job:candidate,provider,vault,signature,env:cfg};
 assert.equal((await validateResearchApproval(args)).evidence.state,"evidence_verified");
 await assert.rejects(validateResearchApproval({...args,signature:await worker.signMessage(researchApprovalMessage(candidate))}),/Invalid research approval/);
 await assert.rejects(validateResearchApproval({...args,env:{...cfg,SETTLEMENT_PAUSED:"true"}}),/unavailable/);
 evidence=null;await assert.rejects(approveJob(pool,vault,provider,candidate.id,signature,cfg),/Verified native evidence required/);
 evidence={...record,external:true};await assert.rejects(approveJob(pool,vault,provider,candidate.id,signature,cfg),/Verified native evidence required/);
 evidence=record;current={...candidate,result:{...result,result:{...result.result,artifact:{...result.result.artifact,source:"fake"}}}};
 await assert.rejects(approveJob(pool,vault,provider,candidate.id,signature,cfg),/evidence mismatch/i);
 assert.equal(approved,0);assert.equal(rolledBack,3);
 current=candidate;
 assert.equal((await approveJob(pool,vault,provider,candidate.id,signature,cfg)).status,"approved");assert.equal(approved,1);
});
