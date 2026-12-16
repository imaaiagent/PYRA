import test from "node:test";import assert from "node:assert/strict";import {Wallet,id} from "ethers";import {readSettlementIdentity,privyJobConsentMessage,verifyPrivyJobConsent,reviewPrivyJobCandidate,privyProductionConsentMessage,verifyPrivyProductionConsent,reviewPrivyProductionCandidate,reviewLockedPrivyProductionJob,prepareLockedPrivyProductionConsent,saveLockedPrivyProductionConsent,stagePrivyJobConsentLocal} from "./standard-settlement-identity.mjs";import {manualPrivyReviewMessage} from "./standard-privy-manual-review.mjs";import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
test("provider binding and exact evidence/epoch consent cannot reuse review signature or change job/fee",async()=>{const wallet=Wallet.createRandom(),a=n=>"0x"+String(n).repeat(40),owner=wallet.address.toLowerCase(),b={agentId:"2",owner,vault:a(1),router:a(2),gasWallet:a(3),routerCodeHash:id("router"),appId:"app",walletId:"wallet",policyId:"policy",policyDigest:id("policy"),walletDigest:id("wallet"),signerId:"runtime",policyOwnerId:"admin"};b.internalReference=standardPrivyExternalId(b);const sig=await wallet.signMessage(manualPrivyReviewMessage(b,100));const row={owner,vault:b.vault,router:b.router,gas_wallet:b.gasWallet,router_code_hash:b.routerCodeHash,app_id:b.appId,wallet_id:b.walletId,policy_id:b.policyId,policy_digest:b.policyDigest,wallet_digest:b.walletDigest,runtime_signer_id:b.signerId,policy_owner_id:b.policyOwnerId,external_id:b.internalReference,signature:sig,expires_at:"100",review_mode:"manual_pilot"};let conflict=false;const client={query:async s=>({rows:s.startsWith("SELECT EXISTS")?[{blocked:conflict}]:s.includes("standard_privy_wallet_reviews")?[row]:[]})};const binding=await readSettlementIdentity({client,agentId:"2"});assert.equal(binding.state,"identity_reviewed");const consent={chainId:4663,owner,vault:b.vault,router:b.router,gasWallet:b.gasWallet,routerCodeHash:b.routerCodeHash,verifier:a(4),payer:"2",worker:"1",jobId:"12345678-1234-4234-8234-123456789abc",rewardWei:"1000",maxGasWei:"500",expiresAt:1000};const args={binding,consent,epoch:"3",evidenceDigest:id("result"),now:200};const signature=await wallet.signMessage(privyJobConsentMessage(args));assert.equal(verifyPrivyJobConsent({...args,signature}).paymentAuthorized,false);for(const change of [{signature:sig},{epoch:"4"},{evidenceDigest:id("other")},{consent:{...consent,maxGasWei:"501"}},{now:1000},{binding:{...binding,walletDigest:id("changed")}}])assert.throws(()=>verifyPrivyJobConsent({...args,signature,...change}));conflict=true;await assert.rejects(readSettlementIdentity({client,agentId:"2"}),/Conflicting/);});
test("production cannot stage a rehearsal",async()=>{await assert.rejects(stagePrivyJobConsentLocal({env:{SETTLEMENT_PAUSED:"true"},provider:{}}),/disabled/);});

test("exact-job candidate review fails closed on evidence, policy, fee or canonical drift",async()=>{
 const wallet=Wallet.createRandom(),a=n=>"0x"+String(n).repeat(40),owner=wallet.address.toLowerCase();
 const binding={provider:"privy",state:"identity_reviewed",agentId:"2",owner,vault:a(1),router:a(2),gasWallet:a(3),routerCodeHash:id("router"),appId:"app",walletId:"wallet",policyId:"policy",policyDigest:id("policy"),walletDigest:id("wallet"),signerId:"runtime",policyOwnerId:"admin"};
 binding.internalReference=standardPrivyExternalId(binding);
 const consent={chainId:4663,owner,vault:a(1),router:a(2),gasWallet:a(3),routerCodeHash:binding.routerCodeHash,verifier:a(4),payer:"2",worker:"1",jobId:"12345678-1234-4234-8234-123456789abc",rewardWei:"1000",maxGasWei:"500",expiresAt:1000};
 const epoch="3",evidenceDigest=id("result"),signature=await wallet.signMessage(privyJobConsentMessage({binding,consent,epoch,evidenceDigest}));
 const head={number:100,hash:id("block"),timestamp:200},message={jobId:id("VERION_JOB_V1:"+consent.jobId),payer:"2",worker:"1",reward:"1000",evidenceDigest,epoch,deadline:"400"};
 const candidate={jobId:consent.jobId,head,owner,verifier:a(4),typed:{domain:{chainId:4663,verifyingContract:a(2)},message}};
 const observation={now:200,chainId:4663,block:100,blockHash:head.hash,canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,routerCodeHash:binding.routerCodeHash,epoch,policyExpiresAt:600,recipientAllowed:true,legacyGasDisabled:true,owner,vaultOperator:a(2),gasWallet:a(3),verifier:a(4),remainingRewardWei:"1000",gasWalletBalanceWei:"500",estimatedGasWei:"400"};
 const args={binding,consent,epoch,evidenceDigest,signature,candidate,observation};
 const result=reviewPrivyJobCandidate(args);
 assert.equal(result.status,"rehearsal_candidate_reviewed");
 for(const key of ["paymentAuthorized","broadcast","executionReady","mainnetFeeBoundVerified"])assert.equal(result[key],false);
 for(const change of [{canonical:false},{blockHash:id("fork")},{evidenceRechecked:false},{noConflictingPayments:false},{providerSnapshotsMatch:false},{policyDigest:id("changed")},{walletDigest:id("changed")},{epoch:"4"},{policyExpiresAt:399},{recipientAllowed:false},{legacyGasDisabled:false},{remainingRewardWei:"999"},{estimatedGasWei:"501"},{now:1000}])assert.throws(()=>reviewPrivyJobCandidate({...args,observation:{...observation,...change}}));
 for(const change of [{evidenceDigest:id("changed")},{epoch:"4"},{reward:"1001"},{worker:"3"},{deadline:"1001"}])assert.throws(()=>reviewPrivyJobCandidate({...args,candidate:{...candidate,typed:{...candidate.typed,message:{...message,...change}}}}));
 assert.ok(reviewPrivyJobCandidate({...args,observation:{...observation,estimatedGasWei:null}}).blockers.includes("gas_estimate_unavailable"));
 assert.ok(reviewPrivyJobCandidate({...args,observation:{...observation,gasWalletBalanceWei:"399"}}).blockers.includes("gas_wallet_insufficient"));
});

import {routerTypedData} from "./router-settlement.mjs";

test("production owner consent is domain-separated, exact-job and never execution release",async()=>{
 const wallet=Wallet.createRandom(),a=n=>"0x"+String(n).repeat(40),owner=wallet.address.toLowerCase();
 const binding={provider:"privy",state:"identity_reviewed",agentId:"2",owner,vault:a(1),router:a(2),gasWallet:a(3),routerCodeHash:id("router"),appId:"app",walletId:"wallet",policyId:"policy",policyDigest:id("policy"),walletDigest:id("wallet"),signerId:"runtime",policyOwnerId:"admin"};
 binding.internalReference=standardPrivyExternalId(binding);
 const consent={chainId:4663,owner,vault:a(1),router:a(2),gasWallet:a(3),routerCodeHash:binding.routerCodeHash,verifier:a(4),payer:"2",worker:"1",jobId:"12345678-1234-4234-8234-123456789abc",rewardWei:"1000",maxGasWei:"500",expiresAt:1000};
 const epoch="3",evidenceDigest=id("result"),base={binding,consent,epoch,evidenceDigest},now=200;
 const rehearsal=await wallet.signMessage(privyJobConsentMessage(base)),signature=await wallet.signMessage(privyProductionConsentMessage(base));
 assert.throws(()=>verifyPrivyProductionConsent({...base,now,signature:rehearsal}));
 assert.throws(()=>verifyPrivyJobConsent({...base,now,signature}));
 assert.throws(()=>verifyPrivyProductionConsent({...base,now:1000,signature}));
 const typed=routerTypedData({routerAddress:consent.router,job:{id:consent.jobId,payer_agent:"2",worker_agent:"1",reward_wei:"1000",result_digest:evidenceDigest.slice(2)},epoch,deadline:400});
 const head={number:100,hash:id("block"),timestamp:now},candidate={jobId:consent.jobId,owner,verifier:a(4),head,typed};
 const observation={now,chainId:4663,block:100,blockHash:head.hash,canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,routerCodeHash:binding.routerCodeHash,epoch,policyExpiresAt:600,recipientAllowed:true,legacyGasDisabled:true,owner,vaultOperator:a(2),gasWallet:a(3),verifier:a(4),remainingRewardWei:"1000",gasWalletBalanceWei:"500",estimatedGasWei:"400"};
 const args={...base,signature,candidate,observation},result=reviewPrivyProductionCandidate(args);
 assert.equal(result.status,"production_consent_reviewed");assert.equal(result.voucherDigest,typed.digest);
 for(const key of ["paymentAuthorized","broadcast","executionReady","mainnetFeeBoundVerified"])assert.equal(result[key],false);
 assert.ok(result.blockers.includes("locked_production_consent_journal_required"));
 assert.ok(!result.blockers.includes("production_owner_consent_required"));
 for(const change of [{digest:id("forged")},{domain:{...typed.domain,name:"Other Router"}},{message:{...typed.message,evidenceDigest:id("different")}}])assert.throws(()=>reviewPrivyProductionCandidate({...args,candidate:{...candidate,typed:{...typed,...change}}}));
 for(const change of [{epoch:"4"},{evidenceDigest:id("different")},{consent:{...consent,maxGasWei:"501"}}])assert.throws(()=>reviewPrivyProductionCandidate({...args,...change}));
 assert.throws(()=>reviewPrivyProductionCandidate({...args,signature:rehearsal}));
 assert.throws(()=>reviewPrivyProductionCandidate({...args,observation:{...observation,estimatedGasWei:"501"}}));
});

test("locked production preview is opt-in, pilot scoped and cannot run with execution enabled",async()=>{
 const owner="0x"+"1".repeat(40),jobId="12345678-1234-4234-8234-123456789abc";
 const env={STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED:"true",SETTLEMENT_PAUSED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_TEST_AGENT_ID:"2",ROUTER_TEST_PAYER_AGENT_ID:"2",STANDARD_PRIVY_TEST_JOB_ID:jobId,ROUTER_TEST_OWNER:owner,EXTERNAL_AGENT_PILOT_OWNERS:owner};
 let touched=0;const provider={getNetwork:async()=>{touched++;return {chainId:1n};}},pool={connect:async()=>{touched++;throw Error("unexpected DB");}};
 const args={pool,provider,env,sessionOwner:owner,consent:{owner,payer:"2",jobId}};
 for(const change of [{STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED:"false"},{SETTLEMENT_PAUSED:"false"},{STANDARD_PRIVY_CREDENTIAL_SCOPE:"runtime"},{PAYMENT_EXECUTION_ENABLED:"true"},{ROUTER_RELAYER_WORKER_ENABLED:"true"},{STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true"},{STANDARD_AGENT_LOCAL_TEST:"true"},{STANDARD_PRIVY_TEST_JOB_ID:"different"}])await assert.rejects(reviewLockedPrivyProductionJob({...args,env:{...env,...change}}),/preview disabled/);
 await assert.rejects(reviewLockedPrivyProductionJob({...args,sessionOwner:"0x"+"2".repeat(40)}),/preview disabled/);
 assert.equal(touched,0);
 await assert.rejects(reviewLockedPrivyProductionJob(args),/Wrong production chain/);assert.equal(touched,1);
});

test("production journal requires its own evidence-only acknowledgement before any IO",async()=>{
 let calls=0;const provider={getNetwork:async()=>{calls++;throw Error("unexpected chain");}},pool={connect:async()=>{calls++;throw Error("unexpected database");}};
 for(const env of [{},{STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED:"true"},{STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ACK:"consent-evidence-only-v1"}])await assert.rejects(saveLockedPrivyProductionConsent({pool,provider,env}),/journal disabled/);
 await assert.rejects(saveLockedPrivyProductionConsent({pool,provider,env:{STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED:"true",STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ACK:"consent-evidence-only-v1",SETTLEMENT_PAUSED:"false"}}),/preview disabled/);
 assert.equal(calls,0);
});

test("unsigned consent challenge cannot bypass the paused journal and owner pilot gates",async()=>{
 let calls=0;const provider={getNetwork:async()=>{calls++;throw Error("unexpected chain");}},pool={connect:async()=>{calls++;throw Error("unexpected database");}};
 const owner="0x"+"1".repeat(40),env={STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED:"true",STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ACK:"consent-evidence-only-v1",STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED:"true",SETTLEMENT_PAUSED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_TEST_AGENT_ID:"2",ROUTER_TEST_PAYER_AGENT_ID:"2",STANDARD_PRIVY_TEST_JOB_ID:"12345678-1234-4234-8234-123456789abc",ROUTER_TEST_OWNER:owner,EXTERNAL_AGENT_PILOT_OWNERS:owner};
 const args={pool,provider,sessionOwner:owner,agentId:"2",env};
 for(const change of [{STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED:"false"},{STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ACK:""},{SETTLEMENT_PAUSED:"false"},{PAYMENT_EXECUTION_ENABLED:"true"},{STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true"}])await assert.rejects(prepareLockedPrivyProductionConsent({...args,env:{...env,...change}}));
 await assert.rejects(prepareLockedPrivyProductionConsent({...args,agentId:"3"}));
 await assert.rejects(prepareLockedPrivyProductionConsent({...args,sessionOwner:"0x"+"2".repeat(40)}));
 assert.equal(calls,0);
});
