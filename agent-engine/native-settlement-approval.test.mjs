import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {nativeApprovalMessage,validateNativeApproval} from "./native-settlement-approval.mjs";
async function fixture(){
 const w=Wallet.createRandom(),operator=Wallet.createRandom().address,vault=Wallet.createRandom().address,now=1800000000;
 const approval={jobId:"12345678-1234-4234-8234-123456789abc",payerAgent:"2",workerAgent:"1",rewardWei:"10000000000000",resultDigest:"a".repeat(64),validUntil:now+600,owner:w.address,operator,vault};
 const signature=await w.signMessage(nativeApprovalMessage(approval));
 return {approval,signature,preview:{...approval,checksPassed:true,evidenceVerified:true,confirmations:12,paymentAuthorized:false,paymentExecutionEnabled:false},agent:{owner:w.address,operator},vault,now};
}
test("native consent validates without enabling payment",async()=>{const f=await fixture();assert.equal(validateNativeApproval(f).paymentAuthorized,false);});
for(const [name,mutate] of [
 ["changed reward",f=>f.approval.rewardWei="1"],
 ["changed job",f=>f.approval.jobId="22345678-1234-4234-8234-123456789abc"],
 ["changed digest",f=>f.approval.resultDigest="b".repeat(64)],
 ["changed operator",f=>f.agent.operator=Wallet.createRandom().address],
 ["wrong vault",f=>f.vault=Wallet.createRandom().address],
 ["expired approval",f=>f.now+=601],
 ["failed preflight",f=>f.preview.checksPassed=false],
 ["insufficient confirmations",f=>f.preview.confirmations=11],
 ["wrong signer",f=>f.agent.owner=Wallet.createRandom().address],
 ["changed worker",f=>f.preview.workerAgent="3"]
])test(name,async()=>{const f=await fixture();mutate(f);assert.throws(()=>validateNativeApproval(f));});
