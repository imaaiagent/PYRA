import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,id} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {protocolFeeConsentMessage} from "./protocol-fee-consent.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
import {reviewJournaledFeeReceipt} from "./protocol-fee-journal-recovery.mjs";
const hash=n=>"0x"+n.repeat(32);
async function fixture(){
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),verifier=Wallet.createRandom();
 const binding={provider:"privy",state:"identity_reviewed",agentId:"2",owner:owner.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,gasWallet:gas.address,appId:"test-app",walletId:"fee-wallet",policyId:"fee-policy",policyDigest:hash("ab"),walletDigest:hash("cd"),signerId:"runtime-signer",policyOwnerId:"policy-admin"};
 binding.internalReference=standardPrivyExternalId(binding);
 const job={id:"81000000-0000-4000-8000-000000000099",payer_agent:"2",worker_agent:"1",reward_wei:"10000000000000",result_digest:"ef".repeat(32)};
 const consent={chainId:4663,owner:binding.owner,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,verifier:verifier.address,gasWallet:gas.address,jobId:job.id,payer:"2",worker:"1",rewardWei:job.reward_wei,maxGasWei:"10000000000000",expiresAt:1300};
 const feeTerms={routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasuryAddress:d.treasury,feeBps:20,feeWei:"20000000000",maxTotalWei:"20020000000000"};
 const epoch="3",evidenceDigest="0x"+job.result_digest,env={VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash};
 const message=protocolFeeConsentMessage({binding,consent,epoch,evidenceDigest,feeTerms,env});
 const reservation={job_id:job.id,consent,fee_terms:feeTerms,epoch,evidence_digest:evidenceDigest,proof_digest:id(message),owner_signature:await owner.signMessage(message),policy_digest:binding.policyDigest,wallet_digest:binding.walletDigest,gas_wallet:gas.address.toLowerCase(),reward_wei:job.reward_wei,fee_wei:feeTerms.feeWei,max_gas_wei:consent.maxGasWei,max_total_wei:feeTerms.maxTotalWei,reserved_at:"1000",deadline:"1200",voucher_digest:hash("12")};
 const attempt={job_id:job.id,gas_wallet:reservation.gas_wallet,nonce:"7",envelope_digest:hash("34"),maximum_network_fee_wei:consent.maxGasWei,transaction_value_wei:feeTerms.feeWei,prepared_at:"1050"};
 return {binding,reservation,attempt,job,message};
}
test("fee consent is explicit and not contradictory; unresolved hash never permits retry",async()=>{
 const {message,...args}=await fixture();
 assert.match(message,/fee-bearing exact-job authorization v2/);
 assert.doesNotMatch(message,/no protocol fee/);
 assert.match(message,/Additional protocol fee \(wei\): 20000000000/);
 const r=await reviewJournaledFeeReceipt(args);
 assert.equal(r.status,"hash_unresolved");assert.equal(r.retryAllowed,false);assert.equal(r.broadcast,false);
});
test("journal rejects modified fee, job, identity, signature, expiry and gas ceiling",async()=>{
 const {message,...args}=await fixture();
 for(const mutate of [x=>x.reservation.fee_terms.feeWei="20000000001",x=>x.job.result_digest="aa".repeat(32),x=>x.binding.policyDigest=hash("11"),x=>x.reservation.owner_signature="0x"+"11".repeat(65),x=>x.attempt.prepared_at="1200",x=>x.attempt.maximum_network_fee_wei="10000000000001"]){
 const a=structuredClone(args);mutate(a);const r=await reviewJournaledFeeReceipt(a);
 assert.equal(r.status,"fee_journal_recovery_blocked");assert.equal(r.retryAllowed,false);assert.equal(r.paymentAuthorized,false);
 }
});
test("journaled hash with missing public transaction never permits replay",async()=>{
 const {message,...args}=await fixture();
 const r=await reviewJournaledFeeReceipt({...args,hashRecord:{job_id:args.job.id,tx_hash:hash("12")},provider:{getNetwork:async()=>({chainId:4663n}),getTransaction:async()=>null}});
 assert.equal(r.status,"receipt_unresolved");assert.equal(r.retryAllowed,false);
});
