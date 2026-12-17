import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {feeWalletReviewMessage} from "./protocol-fee-wallet-binding.mjs";
import {verifyFeeOwnerReviewPackage,reviewFeeOwnerIdentity} from "./protocol-fee-owner-review.mjs";
test("exact owner identity signature validates offline; no execution or journal authority",async()=>{
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),old=Wallet.createRandom();
 const legacy={walletId:"old-wallet",policyId:"old-policy",signerId:"old-signer",gasWallet:old.address};
 const binding={jobId:"81000000-0000-4000-8000-000000000099",agentId:"2",owner:owner.address,gasWallet:gas.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:"10000000000000",feeWei:"20000000000",appId:"app",walletId:"fee-wallet",policyId:"fee-policy",signerId:"fee-signer",policyOwnerId:"admin",policyDigest:"0x"+"11".repeat(32),walletDigest:"0x"+"22".repeat(32)};
 const expiresAt=1240,now=1000;
 const preview={status:"fee_identity_preview_observed",walletUnfundedObserved:true,binding,legacy,expiresAt:1240};
 const pkg={binding,legacy,expiresAt,signature:await owner.signMessage(feeWalletReviewMessage({binding,legacy,expiresAt}))};
 const r=verifyFeeOwnerReviewPackage({preview,package:pkg,now});
 assert.equal(r.status,"fee_owner_review_signature_verified_only");
 for(const k of ["paymentAuthorized","broadcast","executionReady","collectionEnabled","providerEnforcementVerified","journalPersisted"])assert.equal(r[k],false);
 for(const patch of [{signature:await old.signMessage(feeWalletReviewMessage({binding,legacy,expiresAt}))},{expiresAt:1241},{binding:{...binding,policyDigest:"0x"+"33".repeat(32)}},{legacy:{...legacy,signerId:"other"}},{authorizePayment:true}])assert.throws(()=>verifyFeeOwnerReviewPackage({preview,package:{...pkg,...patch},now}));
 assert.throws(()=>verifyFeeOwnerReviewPackage({preview,package:pkg,now:1240}));
 assert.throws(()=>verifyFeeOwnerReviewPackage({preview:{...preview,walletUnfundedObserved:false},package:pkg,now}));
});
test("review verification disabled by default and never runs alongside journal writing",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected call")};
 const env={VERION_PROTOCOL_FEE_OWNER_REVIEW_VERIFY_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only"};
 for(const e of [{},{...env,VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED:"true"},{...env,SETTLEMENT_PAUSED:"false"}]){
 const r=await reviewFeeOwnerIdentity({env:e,pool:{connect:fail},provider:{getBlock:fail},fetchImpl:fail});assert.equal(r.status,"disabled");assert.equal(r.paymentAuthorized,false);
 }
 assert.equal(calls,0);
});
