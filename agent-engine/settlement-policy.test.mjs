import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {settlementPolicyMessage,validateSettlementCandidate} from "./settlement-policy.mjs";
const owner=Wallet.createRandom(),operator=Wallet.createRandom();
async function fixture(){
 const policy={agentId:"2",operator:operator.address,enabled:true,maxPaymentWei:"1000",dailyBudgetWei:"2000",totalBudgetWei:"3000",maxGasWei:"100",validUntil:2000,nonce:1};
 return {policy,signature:await owner.signMessage(settlementPolicyMessage(policy)),agent:{owner:owner.address,operator:operator.address,balance:10000n,maxPayment:1000n},job:{id:"job",payer_agent:"2",worker_agent:"1",status:"pending",task:{type:"chain_snapshot"},marketplaceMatched:true,created_at:new Date(1500000),reward_wei:"1000",result:{digest:"digest"}},proposal:{job_id:"job",worker_agent:"1",result_digest:"digest"},evidence:{jobId:"job",agentId:"1",state:"evidence_verified",paymentAuthorized:false,resultDigest:"digest",confirmations:12},usage:{dailyWei:"0",totalWei:"0"},gasWei:"100",now:1600,authorizedAt:1400000};
}
test("valid consent yields preview only",async()=>{const f=await fixture();assert.deepEqual(validateSettlementCandidate(f),{jobId:"job",rewardWei:"1000",eligible:true,paymentAuthorized:false,mode:"preview"});});
for(const [name,change] of Object.entries({paused:f=>f.paused=true,expired:f=>f.now=2000,owner:f=>f.agent.owner=Wallet.createRandom().address,operator:f=>f.agent.operator=Wallet.createRandom().address,wrongPayer:f=>f.job.payer_agent="3",oldJob:f=>f.authorizedAt=1600000,unmatched:f=>f.job.marketplaceMatched=false,wrongDigest:f=>f.job.result.digest="different",unverified:f=>f.evidence.state="invalid",fewConfirmations:f=>f.evidence.confirmations=11,gas:f=>f.gasWei="101",daily:f=>f.usage.dailyWei="1001",total:f=>f.usage.totalWei="2001",balance:f=>f.agent.balance=999n,reward:f=>f.job.reward_wei="1001",changedPolicy:f=>f.policy.totalBudgetWei="4000",completed:f=>f.job.status="completed"})){
 test("reject "+name,async()=>{const f=await fixture();change(f);assert.throws(()=>validateSettlementCandidate(f));});
}
