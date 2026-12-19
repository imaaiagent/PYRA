import {bindJournaledJobReview} from "./protocol-fee-job-scope.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,id} from "ethers";
import {randomUUID} from "node:crypto";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {buildJobFeeReview,verifyJobFeeReview} from "./protocol-fee-job-authorization.mjs";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
async function fixture(i){
 const owner=Wallet.createRandom(),legacyWallet=Wallet.createRandom(),gas=Wallet.createRandom(),verifier=Wallet.createRandom();
 const jobId=randomUUID(),payer=String(i+10),worker=String(i+20),reward=BigInt(i)*10000000000000n,fee=reward/500n,cap=BigInt(i)*2000000000000n,now=1000,deadline=1300,epoch=String(i+4);
 const evidenceDigest=id("fixture evidence "+i);
 const binding={jobId,agentId:payer,owner:owner.address,gasWallet:gas.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:String(reward),feeWei:String(fee),appId:"fixture-app",walletId:"wallet-"+i,policyId:"policy-"+i,signerId:"signer-"+i,policyOwnerId:"fixture-admin",policyDigest:id("policy "+i),walletDigest:id("wallet "+i)};
 const legacy={walletId:"legacy-wallet-"+i,policyId:"legacy-policy-"+i,signerId:"legacy-signer-"+i,gasWallet:legacyWallet.address};
 const scope={binding,legacy,workerAgent:worker,epoch,evidenceDigest,deadline,nonce:i-1,maxGasWei:String(cap),maxTotalWei:String(reward+fee+cap),verifier:verifier.address};
 const typed=routerTypedData({routerAddress:d.router,job:{id:jobId,payer_agent:payer,worker_agent:worker,reward_wei:String(reward),result_digest:evidenceDigest.slice(2)},epoch,deadline});
 const candidate={jobId,owner:owner.address,verifier:verifier.address,head:{timestamp:now,number:123},typed};
 const args={scope,candidate,gasWalletBalanceWei:fee+cap,now},p=buildJobFeeReview(args);
 const pkg={ownerReview:{binding:p.binding,legacy:p.legacy,expiresAt:p.expiresAt,signature:await owner.signMessage(p.identityMessage)},consent:p.consent,feeTerms:p.feeTerms,epoch:p.epoch,evidenceDigest:p.evidenceDigest,deadline:p.deadline,ownerSignature:await owner.signMessage(p.consentMessage),approval:{terms:p.terms,signature:await owner.signMessage(p.releaseMessage)}};
 return {scope,args,p,pkg,now};
}
test("per-job review supports different owners, wallets, rewards and nonces without relaxing the pilot",async()=>{
 const a=await fixture(1),b=await fixture(2);
 for(const f of [a,b]){
  const r=verifyJobFeeReview(f);
  assert.equal(r.status,"job_fee_review_verified_only");assert.equal(r.jobId,f.scope.binding.jobId);
  assert.equal(r.proofDigest,f.p.terms.proofDigest);assert.equal(r.voucherDigest,f.p.voucherDigest);
  assert.equal(r.paymentAuthorized,false);assert.equal(r.broadcast,false);
  assert.throws(()=>verifyFeeOperatorPackage({pkg:f.pkg,owner:f.scope.binding.owner,now:f.now}));
 }
 assert.notEqual(a.p.voucherDigest,b.p.voucherDigest);
 assert.throws(()=>verifyJobFeeReview({...a,pkg:b.pkg}));
 assert.throws(()=>verifyJobFeeReview({...a,pkg:{...a.pkg,approval:b.pkg.approval}}));
 for(const patch of [{nonce:4},{workerAgent:"99"},{evidenceDigest:id("wrong")},{epoch:"99"},{maxGasWei:"1"},{binding:{...a.scope.binding,walletId:"wrong"}},{verifier:b.scope.verifier}])assert.throws(()=>verifyJobFeeReview({...a,scope:{...a.scope,...patch}}));
 assert.throws(()=>verifyJobFeeReview({...a,now:1300}));
 assert.throws(()=>buildJobFeeReview({...a.args,gasWalletBalanceWei:0n}));
 assert.throws(()=>buildJobFeeReview({...a.args,candidate:{...a.args.candidate,typed:{...a.args.candidate.typed,message:{...a.args.candidate.typed.message,reward:"1"}}}}));
});

test("journal scope cannot substitute job, evidence, owner, or pending nonce",async()=>{
 for(const i of [1,2]){
  const f=await fixture(i),s=f.scope;
  const job={id:s.binding.jobId,payer_agent:s.binding.agentId,worker_agent:s.workerAgent,reward_wei:s.binding.rewardWei,status:"pending",approval_signature:null,result_digest:s.evidenceDigest.slice(2),evidence_result_digest:s.evidenceDigest.slice(2),evidence_state:"evidence_verified",evidence_payment_authorized:false,result_payment_authorized:false};
  const args={job,identity:{binding:s.binding,legacy:s.legacy},candidate:f.args.candidate,sessionOwner:s.binding.owner,nonce:s.nonce,pendingNonce:s.nonce,maxGasWei:s.maxGasWei,maxTotalWei:s.maxTotalWei,gasWalletBalanceWei:f.args.gasWalletBalanceWei};
  const r=bindJournaledJobReview(args);
  assert.equal(r.review.terms.proofDigest,f.p.terms.proofDigest);assert.equal(r.review.voucherDigest,f.p.voucherDigest);assert.equal(r.paymentAuthorized,false);
  for(const patch of [{status:"completed"},{approval_signature:"existing"},{worker_agent:"99"},{result_digest:id("wrong").slice(2)},{evidence_state:"unchecked"},{evidence_payment_authorized:true},{result_payment_authorized:null}])assert.throws(()=>bindJournaledJobReview({...args,job:{...job,...patch}}));
  assert.throws(()=>bindJournaledJobReview({...args,pendingNonce:s.nonce+1}));
  assert.throws(()=>bindJournaledJobReview({...args,sessionOwner:Wallet.createRandom().address}));
 }
});

import {PAYMENT_CONFLICT_TABLES,classifyPlanningConflicts,observePlanningConflicts,projectJobPaymentPlan,classifyWalletPlanningBatch,readMultiJobPaymentPlan} from "./multi-job-payment-plan.mjs";
test("multi-job public-safe plans preserve distinct owners, agents, rewards and nonzero nonces",async()=>{
 const a=await fixture(1),b=await fixture(2);
 for(const f of [a,b]){
  const s=f.scope,plan=projectJobPaymentPlan({review:f.p,scope:s,owner:s.binding.owner,now:f.now});
  assert.equal(plan.status,"job_payment_plan_review_only");
  assert.equal(plan.jobId,s.binding.jobId);assert.equal(plan.nonce,s.nonce);
  assert.equal(plan.rewardWei,s.binding.rewardWei);assert.equal(plan.feeWei,s.binding.feeWei);
  assert.equal(plan.maxTotalWei,s.maxTotalWei);
  for(const k of ["paymentAuthorized","broadcast","retryAllowed","executionReady","collectionEnabled"])assert.equal(plan[k],false);
  for(const k of ["binding","legacy","signature","proofDigest","voucherDigest","walletId","policyId","gasWallet","ownerReview"])assert.equal(Object.hasOwn(plan,k),false);
  assert.throws(()=>projectJobPaymentPlan({review:f.p,scope:s,owner:Wallet.createRandom().address,now:f.now}));
  assert.throws(()=>projectJobPaymentPlan({review:{...f.p,terms:{...f.p.terms,maxTotalWei:"1"}},scope:s,owner:s.binding.owner,now:f.now}));
  assert.throws(()=>projectJobPaymentPlan({review:f.p,scope:s,owner:s.binding.owner,now:s.deadline}));
 }
 assert.throws(()=>projectJobPaymentPlan({review:a.p,scope:b.scope,owner:b.scope.binding.owner,now:b.now}));
});
test("multi-job planning fences existing payment records and unknown journal state",async()=>{
 const observations=PAYMENT_CONFLICT_TABLES.map(table=>({table,exists:false}));
 assert.equal(classifyPlanningConflicts(observations).status,"no_payment_conflict_observed");
 for(const table of PAYMENT_CONFLICT_TABLES){
  const r=classifyPlanningConflicts(observations.map(o=>({...o,exists:o.table===table})));
  assert.equal(r.status,"existing_payment_review_required");assert.equal(r.broadcast,false);
 }
 assert.throws(()=>classifyPlanningConflicts(observations.slice(1)));
 assert.throws(()=>classifyPlanningConflicts([...observations.slice(1),observations[1]]));
 const jobId=randomUUID(),calls=[];
 const client={query:async(q,args)=>{calls.push(q);assert.deepEqual(args,[jobId]);return {rows:[{present:false}]};}};
 assert.equal((await observePlanningConflicts(client,jobId)).status,"no_payment_conflict_observed");
 assert.equal(calls.length,PAYMENT_CONFLICT_TABLES.length);assert.ok(calls.every(q=>q.startsWith("SELECT EXISTS")));
 await assert.rejects(()=>observePlanningConflicts({query:async()=>({rows:[]})},jobId));
 await assert.rejects(()=>observePlanningConflicts({query:async()=>{throw Error("relation missing");}},jobId));
 const blocked=await readMultiJobPaymentPlan({jobId:"invalid",pool:{connect(){throw Error("unexpected");}}});
 assert.equal(blocked.status,"job_payment_plan_unavailable");assert.equal(blocked.broadcast,false);
});
test("same-wallet jobs require serialization even when proposed nonces differ",()=>{
 const wallet=Wallet.createRandom().address,other=Wallet.createRandom().address;
 const entries=[{jobId:randomUUID(),wallet,nonce:4},{jobId:randomUUID(),wallet:wallet.toLowerCase(),nonce:5},{jobId:randomUUID(),wallet:other,nonce:4}];
 const rows=classifyWalletPlanningBatch(entries);
 assert.deepEqual(rows.map(r=>r.status),["wallet_serialization_required","wallet_serialization_required","isolated_wallet_plan_only"]);
 assert.ok(rows.every(r=>r.paymentAuthorized===false&&r.broadcast===false&&r.retryAllowed===false));
 assert.throws(()=>classifyWalletPlanningBatch([entries[0],entries[0]]));
 assert.throws(()=>classifyWalletPlanningBatch([{...entries[0],nonce:-1}]));
});
