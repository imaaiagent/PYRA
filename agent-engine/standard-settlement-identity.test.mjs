import {protocolFeeConsentMessage,verifyProtocolFeeConsent,reviewProtocolFeeEnvelope} from "./protocol-fee-consent.mjs";
import {VERION_APPROVED_TREASURY} from "./protocol-fee-quote.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {Transaction,Interface} from "ethers";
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

import {Interface,Transaction,keccak256} from "ethers";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {reviewReservedPrivyMainnetEnvelope,reviewPinnedPrivySignedEnvelope,preparePinnedPrivyRequest} from "./standard-privy-production-signing.mjs";
test("production-shaped exact fee and signed envelope review rejects reservation, gas, nonce and signer mismatch",async()=>{
 const owner=Wallet.createRandom(),gasWallet=Wallet.createRandom(),verifier=Wallet.createRandom(),a=n=>"0x"+String(n).repeat(40),code="0x6000";
 const binding={provider:"privy",state:"identity_reviewed",agentId:"2",owner:owner.address.toLowerCase(),vault:a(1),router:a(2),gasWallet:gasWallet.address.toLowerCase(),routerCodeHash:keccak256(code),appId:"app",walletId:"wallet",policyId:"policy",policyDigest:id("policy"),walletDigest:id("wallet"),signerId:"runtime",policyOwnerId:"admin"};
 binding.internalReference=standardPrivyExternalId(binding);
 const consent={chainId:4663,owner:binding.owner,vault:binding.vault,router:binding.router,gasWallet:binding.gasWallet,routerCodeHash:binding.routerCodeHash,verifier:verifier.address,payer:"2",worker:"1",jobId:"12345678-1234-4234-8234-123456789abc",rewardWei:"1000",maxGasWei:"500",expiresAt:440};
 const epoch="3",evidenceDigest=id("result"),proofArgs={binding,consent,epoch,evidenceDigest},message=privyProductionConsentMessage(proofArgs),signature=await owner.signMessage(message),head={number:100,hash:id("head"),timestamp:200};
 const journal={job_id:consent.jobId,payer_agent:"2",epoch,evidence_digest:evidenceDigest,consent,signature,proof_digest:id(message),policy_digest:binding.policyDigest,wallet_digest:binding.walletDigest,reviewed_block:100,reviewed_block_hash:head.hash,reviewed_at:200,expires_at:440};
 const typed=routerTypedData({routerAddress:consent.router,job:{id:consent.jobId,payer_agent:"2",worker_agent:"1",reward_wei:"1000",result_digest:evidenceDigest.slice(2)},epoch,deadline:400});
 const candidate={jobId:consent.jobId,owner:binding.owner,verifier:verifier.address,head,typed};
 const verifierSignature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 const observation={now:200,chainId:4663,block:100,blockHash:head.hash,canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,routerCodeHash:binding.routerCodeHash,epoch,policyExpiresAt:600,recipientAllowed:true,legacyGasDisabled:true,legacyEscrowRetainedWei:"0",owner:binding.owner,vaultOperator:binding.router,gasWallet:binding.gasWallet,verifier:verifier.address,remainingRewardWei:"1000",gasWalletBalanceWei:"500",estimatedGasWei:null,nonce:0,pendingNonce:0,journalBlockCanonical:true,journalBlockHash:head.hash};
 const reservation={job_id:consent.jobId,proof_digest:journal.proof_digest,voucher_digest:typed.digest,reserved_at:200,deadline:400,maximum_fee_wei:"500"};
 const feeAbi=new Interface(["function gasEstimateComponents(address,bool,bytes) returns(uint64,uint64,uint256,uint256)"]);
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>head,getCode:async addr=>addr.toLowerCase()===binding.gasWallet?"0x":code,getFeeData:async()=>({maxFeePerGas:2n,maxPriorityFeePerGas:1n}),getBalance:async()=>500n,getTransactionCount:async()=>0,send:async method=>{if(method==="eth_estimateGas")return "0x64";assert.equal(method,"eth_call");return feeAbi.encodeFunctionResult("gasEstimateComponents",[90,10,1,1]);}};
 const env={STANDARD_PRIVY_MAINNET_ENVELOPE_REVIEW_ENABLED:"true",STANDARD_PRIVY_EXACT_FEE_QUOTE_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI:"0"};
 const args={provider,binding,journal,candidate,observation,verifierSignature,reservation,env};
 const preview=await reviewReservedPrivyMainnetEnvelope(args);
 assert.equal(preview.status,"mainnet_unsigned_envelope_reviewed");assert.equal(preview.maximumGasWei,"240");
 const attempt={job_id:consent.jobId,proof_digest:journal.proof_digest,gas_wallet:binding.gasWallet,nonce:0,envelope_digest:preview.envelopeDigest,maximum_fee_wei:"240",prepared_at:200};
 const tx={type:2,chainId:4663,to:binding.router,value:0n,nonce:0,gasLimit:120n,maxFeePerGas:2n,maxPriorityFeePerGas:1n,data:new Interface(ROUTER_ABI).encodeFunctionData("settle",[typed.message,verifierSignature]),accessList:[]};
 const unsigned=Transaction.from(tx).unsignedSerialized;
 const requestEnv={...env,STANDARD_PRIVY_PINNED_REQUEST_REVIEW_ENABLED:"true",STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:journal.proof_digest,STANDARD_PRIVY_TEST_JOB_ID:journal.job_id,STANDARD_PRIVY_TEST_AGENT_ID:"2",STANDARD_PRIVY_TEST_WALLET_ID:binding.walletId,STANDARD_PRIVY_APP_ID:binding.appId,STANDARD_PRIVY_TEST_POLICY_ID:binding.policyId};
 const requestArgs={binding,journal,reservation,attempt,unsigned,env:requestEnv};
 const request=preparePinnedPrivyRequest(requestArgs);
 assert.equal(request.status,"pinned_request_prepared");assert.equal(request.walletId,binding.walletId);assert.equal(request.envelopeDigest,attempt.envelope_digest);
 assert.equal(request.body.method,"eth_signTransaction");
 const p=request.body.params.transaction;
 assert.deepEqual(p,{type:2,chain_id:4663,to:Transaction.from(tx).to,data:tx.data,value:"0x0",nonce:"0x0",gas_limit:"0x78",max_fee_per_gas:"0x2",max_priority_fee_per_gas:"0x1"});
 assert.equal(request.executionReady,false);assert.equal(request.broadcast,false);
 for(const change of [{unsigned:Transaction.from({...tx,gasLimit:121n}).unsignedSerialized},{attempt:{...attempt,envelope_digest:id("bad")}},{env:{...requestEnv,STANDARD_PRIVY_TEST_WALLET_ID:"wrong"}},{env:{...requestEnv,STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true"}},{env:{...requestEnv,STANDARD_PRIVY_PINNED_REQUEST_REVIEW_ENABLED:"false"}}])assert.throws(()=>preparePinnedPrivyRequest({...requestArgs,...change}));
 // Translate the actual request parameters in an isolated mock provider.
 const returned=await gasWallet.signTransaction({type:p.type,chainId:p.chain_id,to:p.to,data:p.data,value:BigInt(p.value),nonce:Number(BigInt(p.nonce)),gasLimit:BigInt(p.gas_limit),maxFeePerGas:BigInt(p.max_fee_per_gas),maxPriorityFeePerGas:BigInt(p.max_priority_fee_per_gas),accessList:[]});
 assert.equal(reviewPinnedPrivySignedEnvelope({binding,journal,reservation,attempt,raw:returned}).envelopeDigest,request.envelopeDigest);
 const raw=await gasWallet.signTransaction(tx),checked=await reviewReservedPrivyMainnetEnvelope({...args,attempt,raw});
 assert.equal(checked.status,"mainnet_signed_envelope_reviewed");assert.equal(checked.txHash,Transaction.from(raw).hash);
 assert.equal(checked.signatureVerified,true);assert.equal(checked.raw,undefined);
 // The original signed response must still reconcile if a new quote
 // would exceed the cap. No provider call is needed for offline identity.
 const driftProvider={...provider,getFeeData:async()=>{throw Error("must not re-quote signed response");}};
 const afterDrift=await reviewReservedPrivyMainnetEnvelope({...args,provider:driftProvider,attempt,raw});
 assert.equal(afterDrift.txHash,checked.txHash);assert.equal(afterDrift.maximumGasWei,"240");assert.equal(afterDrift.retryAllowed,false);
 const pinned=reviewPinnedPrivySignedEnvelope({binding,journal,reservation,attempt,raw});
 assert.equal(pinned.status,"pinned_signature_verified");assert.equal(pinned.txHash,checked.txHash);assert.equal(pinned.executionReady,false);
 for(const change of [{attempt:{...attempt,envelope_digest:id("different")}},{attempt:{...attempt,prepared_at:400}},{reservation:{...reservation,voucher_digest:id("different")}},{journal:{...journal,proof_digest:id("different")}},{raw:await gasWallet.signTransaction({...tx,nonce:1})}])assert.throws(()=>reviewPinnedPrivySignedEnvelope({binding,journal,reservation,attempt,raw,...change}));

 for(const k of ["paymentAuthorized","broadcast","executionReady","mainnetFeeBoundVerified"])assert.equal(checked[k],false);
 for(const change of [{raw},{reservation:{...reservation,voucher_digest:id("wrong")}},{observation:{...observation,pendingNonce:1}},{attempt:{...attempt,maximum_fee_wei:"241"},raw},{attempt,raw:await owner.signTransaction(tx)},{attempt,raw:await gasWallet.signTransaction({...tx,gasLimit:121n})},{provider:{...provider,getFeeData:async()=>({maxFeePerGas:10n,maxPriorityFeePerGas:1n})}},{env:{...env,STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI:"1"}},{env:{...env,PAYMENT_EXECUTION_ENABLED:"true"}}])await assert.rejects(reviewReservedPrivyMainnetEnvelope({...args,...change}));
});


test("paid route requires distinct owner consent, exact fee destination, signed voucher and bounded wallet debit",async()=>{
 const owner=Wallet.createRandom(),verifier=Wallet.createRandom(),a=n=>"0x"+String(n).repeat(40);
 const binding={provider:"privy",state:"identity_reviewed",agentId:"2",owner:owner.address.toLowerCase(),vault:a(1),router:a(2),gasWallet:a(3),routerCodeHash:id("router"),appId:"app",walletId:"wallet",policyId:"policy",policyDigest:id("policy"),walletDigest:id("wallet"),signerId:"runtime",policyOwnerId:"admin"};
 binding.internalReference=standardPrivyExternalId(binding);
 const consent={chainId:4663,owner:binding.owner,vault:binding.vault,router:binding.router,gasWallet:binding.gasWallet,routerCodeHash:binding.routerCodeHash,verifier:verifier.address.toLowerCase(),payer:"2",worker:"1",jobId:"12345678-1234-4234-8234-123456789abc",rewardWei:"10000000000000",maxGasWei:"10000000000000",expiresAt:1000};
 const epoch="3",evidenceDigest=id("result"),now=200,deadline=400;
 const feeTerms={routeAddress:a(5),routeCodeHash:id("route"),treasuryAddress:VERION_APPROVED_TREASURY,feeBps:20,feeWei:"20000000000",maxTotalWei:"20020000000000"};
 const env={VERION_PROTOCOL_TREASURY_ADDRESS:VERION_APPROVED_TREASURY,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:feeTerms.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:feeTerms.routeCodeHash};
 const base={binding,consent,epoch,evidenceDigest,feeTerms,env,now};
 const signature=await owner.signMessage(protocolFeeConsentMessage(base)),authorization={...base,signature};
 assert.equal(verifyProtocolFeeConsent(authorization).feeWei,"20000000000");
 const legacy=await owner.signMessage(privyProductionConsentMessage(base));
 assert.throws(()=>verifyProtocolFeeConsent({...authorization,signature:legacy}));
 assert.throws(()=>verifyPrivyProductionConsent(authorization));
 for(const change of [{now:1000},{epoch:"4"},{evidenceDigest:id("changed")},{feeTerms:{...feeTerms,feeWei:"20000000001"}},{feeTerms:{...feeTerms,maxTotalWei:"20019999999999"}},{feeTerms:{...feeTerms,treasuryAddress:a(6)}},{env:{...env,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:a(6)}}])assert.throws(()=>verifyProtocolFeeConsent({...authorization,...change}));
 const typed=routerTypedData({routerAddress:consent.router,job:{id:consent.jobId,payer_agent:consent.payer,worker_agent:consent.worker,reward_wei:consent.rewardWei,result_digest:evidenceDigest.slice(2)},epoch,deadline});
 const verifierSignature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
 const tx={type:2,chainId:4663,to:feeTerms.routeAddress,value:BigInt(feeTerms.feeWei),nonce:1,gasLimit:250000n,maxFeePerGas:40000000n,maxPriorityFeePerGas:0n,accessList:[],data:abi.encodeFunctionData("settleWithFee",[typed.message,verifierSignature])};
 const observation={canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,legacyGasDisabled:true,recipientAllowed:true,now,chainId:4663,routeCodeHash:feeTerms.routeCodeHash,routerCodeHash:consent.routerCodeHash,epoch,gasWalletBalanceWei:"10020000000000",remainingRewardWei:consent.rewardWei,nonce:1,pendingNonce:1,policyExpiresAt:800,owner:binding.owner,gasWallet:consent.gasWallet,vaultOperator:consent.router,verifier:consent.verifier,routeRouter:consent.router,routeTreasury:VERION_APPROVED_TREASURY,routeFeeBps:20};
 const args={authorization,verifierSignature,deadline,observation,unsigned:Transaction.from(tx).unsignedSerialized};
 const reviewed=reviewProtocolFeeEnvelope(args);
 assert.equal(reviewed.maximumWalletDebitWei,"10020000000000");assert.equal(reviewed.maximumTotalWei,"20020000000000");
 for(const key of ["paymentAuthorized","broadcast","executionReady","collectionEnabled"])assert.equal(reviewed[key],false);
 for(const change of [{to:consent.router},{value:0n},{value:BigInt(feeTerms.feeWei)+1n},{gasLimit:250001n},{nonce:2},{data:"0x"}])assert.throws(()=>reviewProtocolFeeEnvelope({...args,unsigned:Transaction.from({...tx,...change}).unsignedSerialized}));
 for(const change of [{canonical:false},{gasWalletBalanceWei:"10019999999999"},{pendingNonce:2},{routeTreasury:a(6)},{legacyGasDisabled:false},{policyExpiresAt:399}])assert.throws(()=>reviewProtocolFeeEnvelope({...args,observation:{...observation,...change}}));
});
