import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {feeRouteIdentity as d,buildFeePolicyPlan} from "./protocol-fee-release.mjs";
import {privySnapshotDigest} from "./standard-privy-readonly.mjs";
import {normalizeFeeIdentity,feeWalletReviewMessage,verifyFeeWalletReview,inspectFeeProviderSnapshots,probeFeeWalletIdentity} from "./protocol-fee-wallet-binding.mjs";
function fixture(){
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),legacyGas=Wallet.createRandom();
 const legacy={walletId:"legacy-wallet",policyId:"legacy-policy",signerId:"legacy-signer",gasWallet:legacyGas.address};
 const binding={jobId:"81000000-0000-4000-8000-000000000099",agentId:"2",owner:owner.address,gasWallet:gas.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:"10000000000000",feeWei:"20000000000",appId:"app",walletId:"fee-wallet",policyId:"fee-policy",signerId:"fee-signer",policyOwnerId:"admin"};
 const plan=buildFeePolicyPlan(binding);
 const policy={id:binding.policyId,owner_id:binding.policyOwnerId,version:plan.version,chain_type:plan.chain_type,rules:plan.rules};
 const wallet={id:binding.walletId,address:binding.gasWallet,chain_type:"ethereum",owner_id:binding.policyOwnerId,policy_ids:[binding.policyId],additional_signers:[{signer_id:binding.signerId,override_policy_ids:[binding.policyId]}],external_id:null,exported_at:null,archived_at:null,imported_at:null};
 binding.policyDigest=privySnapshotDigest(policy);binding.walletDigest=privySnapshotDigest(wallet);
 return {owner,binding,legacy,policy,wallet};
}
test("fee wallet identity requires a separate wallet, policy and signer, pins exact job and fee",async()=>{
 const {owner,binding,legacy}=fixture(),expiresAt=1240,now=1000;
 const message=feeWalletReviewMessage({binding,legacy,expiresAt}),signature=await owner.signMessage(message);
 const r=verifyFeeWalletReview({binding,legacy,expiresAt,now,signature});
 assert.equal(r.status,"fee_identity_review_verified");assert.equal(r.paymentAuthorized,false);assert.equal(r.broadcast,false);
 for(const change of [{walletId:legacy.walletId},{policyId:legacy.policyId},{signerId:legacy.signerId},{gasWallet:legacy.gasWallet},{feeWei:"20000000001"},{routeAddress:d.router},{jobId:"81000000-0000-4000-8000-000000000100"}]){
 assert.throws(()=>verifyFeeWalletReview({binding:{...binding,...change},legacy,expiresAt,now,signature}));
 }
 assert.throws(()=>verifyFeeWalletReview({binding,legacy,expiresAt,now:1240,signature}));
});
test("exact snapshots match; extra permissions, imported or exported wallet, wrong signer and policy drift fail closed",()=>{
 const {binding,legacy,policy,wallet}=fixture();
 const args={binding,legacy,policy,wallet};
 assert.equal(inspectFeeProviderSnapshots(args).snapshotsMatch,true);
 for(const change of [x=>x.wallet.policy_ids.push("extra"),x=>x.wallet.additional_signers[0].signer_id=legacy.signerId,x=>x.wallet.exported_at="2026-12-16",x=>x.wallet.imported_at="2026-12-16",x=>x.wallet.external_id="unexpected",x=>x.policy.rules[0].conditions[2].value="0",x=>x.policy.rules.push(x.policy.rules[0])]){
 const a=structuredClone(args);change(a);assert.equal(inspectFeeProviderSnapshots(a).snapshotsMatch,false);
 }
});
test("probe is disabled unless explicitly read-only and paused",async()=>{
 const {binding,legacy}=fixture();
 let calls=0;const fetchImpl=async()=>{calls++;throw Error("must not call");};
 for(const env of [{},{VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true",SETTLEMENT_PAUSED:"false",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only"},{VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_LIVE_BROADCAST_ENABLED:"true"}]){
 assert.equal((await probeFeeWalletIdentity({binding,legacy,env,fetchImpl})).status,"disabled");
 }
 assert.equal(calls,0);
});
