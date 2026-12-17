import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {feeWalletReviewMessage} from "./protocol-fee-wallet-binding.mjs";
import {reserveReviewedFeeJob,prepareAtomicFeeIdentity} from "./protocol-fee-reservation.mjs";
test("reservation refuses disabled and broadcast-enabled configurations without external calls",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected connection")};
 for(const env of [{},{VERION_PROTOCOL_FEE_RESERVATION_ENABLED:"true",VERION_PROTOCOL_FEE_RESERVATION_ACK:"immutable-reservation-review-v1",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"}]){
 await assert.rejects(reserveReviewedFeeJob({env,pool:{connect:fail},provider:{getNetwork:fail},fetchImpl:fail}),/Fee reservation blocked/);
 }
 assert.equal(calls,0);
});

test("atomic identity candidate is exact-job, canonical legacy identity and fresh owner proof only",async()=>{
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),old=Wallet.createRandom();
 const legacy={walletId:"old-wallet",policyId:"old-policy",signerId:"old-signer",gasWallet:old.address.toLowerCase()};
 const previous={...legacy,provider:"privy",owner:owner.address,appId:"app",policyOwnerId:"admin"};
 const job={id:"81000000-0000-4000-8000-000000000099",payer_agent:"2",reward_wei:"10000000000000"};
 const binding={jobId:job.id,agentId:"2",owner:owner.address,gasWallet:gas.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:job.reward_wei,feeWei:"20000000000",appId:"app",walletId:"fee-wallet",policyId:"fee-policy",signerId:"fee-signer",policyOwnerId:"admin",policyDigest:"0x"+"11".repeat(32),walletDigest:"0x"+"22".repeat(32)};
 const expiresAt=1240,ownerReview={binding,legacy,expiresAt,signature:await owner.signMessage(feeWalletReviewMessage({binding,legacy,expiresAt}))};
 const args={job,previous,sessionOwner:owner.address,ownerReview,now:1000};
 const r=prepareAtomicFeeIdentity(args);assert.equal(r.binding.jobId,job.id);assert.equal(r.reviewedAt,1000);assert.equal(r.expiresAt,1240);
 for(const patch of [{now:1240},{job:{...job,reward_wei:"1"}},{previous:{...previous,appId:"other"}},{previous:{...previous,signerId:"other"}},{sessionOwner:old.address},{ownerReview:{...ownerReview,signature:await old.signMessage(feeWalletReviewMessage({binding,legacy,expiresAt}))}},{ownerReview:{...ownerReview,authorizePayment:true}}])assert.throws(()=>prepareAtomicFeeIdentity({...args,...patch}));
});
test("atomic candidate requires its own gate before network or database access",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};
 const owner=Wallet.createRandom().address,jobId="81000000-0000-4000-8000-000000000099",url="postgresql://localhost/fixture";
 const env={VERION_PROTOCOL_FEE_RESERVATION_ENABLED:"true",VERION_PROTOCOL_FEE_RESERVATION_ACK:"immutable-reservation-review-v1",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",ROBINHOOD_DATABASE_URL:url,VERION_PROTOCOL_FEE_TEST_JOB_ID:jobId,ROUTER_TEST_OWNER:owner};
 const args={pool:{options:{connectionString:url},connect:fail},provider:{getNetwork:fail},sessionOwner:owner,jobId,consent:{jobId},deadline:1200,ownerReview:{}};
 for(const patch of [{},{VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED:"true"},{VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED:"true",VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ACK:"exact-job-review-and-reservation-v1",VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED:"true"}])await assert.rejects(reserveReviewedFeeJob({...args,env:{...env,...patch}}),/Fee reservation blocked/);
 assert.equal(calls,0);
});
