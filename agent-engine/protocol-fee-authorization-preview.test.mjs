import {recordGenerationReviewIntake} from "./protocol-fee-generation-intake.mjs";
import {generateKeyPairSync,createHash} from "node:crypto";
import {storeGenerationReviewVoucher,consumeGenerationReviewVoucher} from "./protocol-fee-generation-handoff.mjs";
import {reviewGenerationReceipt,reconcileGenerationAccountingReview} from "./protocol-fee-generation-receipt.mjs";
import {recordGenerationReviewAttempt} from "./protocol-fee-generation-attempt.mjs";
import {reviewStoredGenerationAuthorization,reviewStoredGenerationEnvelope} from "./protocol-fee-generation-authorization.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,id,Interface,Transaction,keccak256} from "ethers";
import {readFileSync} from "node:fs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {verifyFeeOperatorPackage,runFeeOperator} from "./protocol-fee-operator.mjs";
import {buildFeeAuthorizationPreview} from "./protocol-fee-authorization-preview.mjs";
import {verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {verifyFeePilotRelease} from "./protocol-fee-one-shot-pilot.mjs";
import {reviewFeeSuccessorPackage,reviewFeeSuccessorFromJournal} from "./protocol-fee-successor-review.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
test("combined owner preview binds exact job and caps to one deadline, without issuing voucher",async()=>{
 const owner=Wallet.createRandom(),old=Wallet.createRandom(),verifier=Wallet.createRandom();
 const binding={jobId:t.jobId,agentId:t.payerAgent,owner:owner.address,gasWallet:t.feeWalletAddress,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:t.rewardWei,feeWei:t.feeWei,appId:"fixture-app",walletId:"qqc98bqwoawn60bpp44dd3v0",policyId:"bh3pwdxt5thtew4k8jjvk697",signerId:"f1ojsx51vsmz3tfzyk7spy5k",policyOwnerId:"fixture-admin",policyDigest:"0x"+"11".repeat(32),walletDigest:"0x"+"22".repeat(32)};
 const legacy={walletId:"legacy-wallet",policyId:"legacy-policy",signerId:"legacy-signer",gasWallet:old.address.toLowerCase()};
 const typed=routerTypedData({routerAddress:d.router,job:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch:"4",deadline:1300});
 const candidate={jobId:t.jobId,owner:owner.address,verifier:verifier.address,head:{timestamp:1000,number:123},typed};
 const args={binding,legacy,candidate,nonce:0,gasWalletBalanceWei:10020000000000n,now:1000};
 const p=buildFeeAuthorizationPreview(args);
 assert.equal(p.status,"fee_authorization_preview_only");assert.equal(p.paymentAuthorized,false);assert.equal(p.broadcast,false);
 assert.equal(p.expiresAt,1300);assert.equal(p.terms.proofDigest,id(p.consentMessage));assert.equal(p.voucherDigest,typed.digest);assert.equal(p.proposedWalletFundingCapWei,"10020000000000");assert.equal(p.requiresIndependentVerifierVoucher,true);
 assert.equal(verifyFeeWalletReview({binding:p.binding,legacy,expiresAt:p.expiresAt,signature:await owner.signMessage(p.identityMessage),now:1000}).status,"fee_identity_review_verified");
 const env={VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash,VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury};
 const proof=verifyProtocolFeeConsent({binding:p.binding,consent:p.consent,epoch:p.epoch,evidenceDigest:p.evidenceDigest,feeTerms:p.feeTerms,env,now:1000,signature:await owner.signMessage(p.consentMessage)});
 assert.equal(proof.proofDigest,p.terms.proofDigest);
 assert.equal(verifyFeePilotRelease({approval:{terms:p.terms,signature:await owner.signMessage(p.releaseMessage)},owner:owner.address,now:1000,reviewed:{proofDigest:proof.proofDigest,voucherDigest:p.voucherDigest,maximumNetworkFeeWei:"9000000000000",privateEnvelope:{deadline:p.deadline,observation:{nonce:0},ownerGasCapWei:p.terms.maxGasWei,ownerTotalCapWei:p.terms.maxTotalWei}}}),true);
 const pkg={ownerReview:{binding:p.binding,legacy:p.legacy,expiresAt:p.expiresAt,signature:await owner.signMessage(p.identityMessage)},consent:p.consent,feeTerms:p.feeTerms,epoch:p.epoch,evidenceDigest:p.evidenceDigest,deadline:p.deadline,ownerSignature:await owner.signMessage(p.consentMessage),approval:{terms:p.terms,signature:await owner.signMessage(p.releaseMessage)}};
 assert.equal(verifyFeeOperatorPackage({pkg,owner:owner.address,now:1000}).status,"fee_operator_package_verified");
 for(const changed of [{...pkg,deadline:1301},{...pkg,ownerSignature:"0x"+"11".repeat(65)},{...pkg,approval:{...pkg.approval,terms:{...pkg.approval.terms,nonce:1}}},{...pkg,feeTerms:{...pkg.feeTerms,feeWei:"1"}},{...pkg,extra:true}])assert.throws(()=>verifyFeeOperatorPackage({pkg:changed,owner:owner.address,now:1000}));
 assert.throws(()=>verifyFeeOperatorPackage({pkg,owner:owner.address,now:1300}));
 // Real cryptographic verification, using only random local test wallets.
 const nextTyped=routerTypedData({routerAddress:d.router,job:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch:"5",deadline:1620});
 const fresh=buildFeeAuthorizationPreview({...args,now:1320,candidate:{...candidate,head:{timestamp:1320,number:145},typed:nextTyped}});
 const freshPkg={ownerReview:{binding:fresh.binding,legacy:fresh.legacy,expiresAt:fresh.expiresAt,signature:await owner.signMessage(fresh.identityMessage)},consent:fresh.consent,feeTerms:fresh.feeTerms,epoch:fresh.epoch,evidenceDigest:fresh.evidenceDigest,deadline:fresh.deadline,ownerSignature:await owner.signMessage(fresh.consentMessage),approval:{terms:fresh.terms,signature:await owner.signMessage(fresh.releaseMessage)}};
 const previous={review:{...pkg.ownerReview,reviewedAt:1000,reviewDigest:id(p.identityMessage)},reservation:{consent:pkg.consent,feeTerms:pkg.feeTerms,epoch:pkg.epoch,evidenceDigest:pkg.evidenceDigest,deadline:pkg.deadline,signature:pkg.ownerSignature,reservedAt:1000,proofDigest:p.terms.proofDigest,voucherDigest:p.voucherDigest}};
 const tables=["protocol_fee_wallet_reviews","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes","protocol_fee_receipt_links","confirmed_job_payments","router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","privy_production_consents","privy_voucher_reservations","privy_execution_attempts","standard_job_consents","agent_aa_attempts","privy_voucher_handoffs","privy_execution_hashes","privy_execution_receipts","router_relay_attempts"];
 const observation={canonical:true,timestamp:1320,confirmedTimestamp:1305,settled:false,nonceLatest:0,noncePending:0,jobStatus:"pending",approvalPresent:false,deadline:1300,jobId:t.jobId,epoch:"4",proofDigest:p.terms.proofDigest,voucherDigest:p.voucherDigest,counts:{...Object.fromEntries(tables.map(x=>[x,0])),protocol_fee_wallet_reviews:1,protocol_fee_reservations:1}};
 const reviewArgs={previous,pkg:freshPkg,owner:owner.address,observation,now:1320};
 const reviewed=reviewFeeSuccessorPackage(reviewArgs);
 assert.equal(reviewed.status,"fee_successor_package_reviewed_only");assert.equal(reviewed.proofDigest,fresh.terms.proofDigest);assert.equal(reviewed.previousProofDigest,p.terms.proofDigest);
 for(const k of ["paymentAuthorized","broadcast","retryAllowed","recoveryAuthorized"])assert.equal(reviewed[k],false);
 assert.equal(Object.hasOwn(reviewed,"signature"),false);
 // Exercise actual journal column mapping and the existing signature verifier.
 const journal={
  protocol_fee_wallet_reviews:{job_id:t.jobId,agent_id:t.payerAgent,binding:pkg.ownerReview.binding,legacy_identity:pkg.ownerReview.legacy,review_digest:id(p.identityMessage),owner_signature:pkg.ownerReview.signature,reviewed_at:"1000",expires_at:"1300"},
  protocol_fee_reservations:{job_id:t.jobId,consent:pkg.consent,fee_terms:pkg.feeTerms,epoch:pkg.epoch,evidence_digest:pkg.evidenceDigest,deadline:"1300",owner_signature:pkg.ownerSignature,reserved_at:"1000",proof_digest:p.terms.proofDigest,voucher_digest:p.voucherDigest,gas_wallet:pkg.ownerReview.binding.gasWallet,policy_digest:pkg.ownerReview.binding.policyDigest,wallet_digest:pkg.ownerReview.binding.walletDigest,reward_wei:t.rewardWei,fee_wei:t.feeWei,max_gas_wei:pkg.consent.maxGasWei,max_total_wei:pkg.feeTerms.maxTotalWei},
  jobs:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,status:"pending",approved:false,result_digest:t.evidenceDigest.slice(2)},
  native_job_evidence:{result_digest:t.evidenceDigest.slice(2),state:"evidence_verified",authorized:false}
 };
 const journalClient=records=>({query:async(sql,params)=>{
  assert.ok(sql.startsWith("SELECT "));assert.deepEqual(params,[t.jobId]);
  const table=sql.match(/FROM nevo_robinhood\.(\w+)/)[1];
  assert.ok(Object.hasOwn(records,table));
  return {rows:records[table]?[records[table]]:[]};
 }});
 const fromJournal=records=>reviewFeeSuccessorFromJournal({client:journalClient(records),pkg:freshPkg,owner:owner.address,observation,now:1320});
 assert.deepEqual(await fromJournal(journal),reviewed);
 // Atomic intake adapter: valid offline owner signatures, synthetic observation,
 // and a transaction-aware mock. SQL constraints are exercised independently
 // in the disposable PostgreSQL migration test.
 const intakeUrl="postgresql://fixture@127.0.0.1/verion_coordination_test";
 const intakeEnv={NODE_ENV:"test",VERION_COORDINATION_TEST_ONLY:"true",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",VERION_COORDINATION_TEST_DATABASE_URL:intakeUrl};
 const intakeStatements=[];let pendingWrites=[],committedWrites=[],failAt=0;
 const intakeClient={query:async(sql,params)=>{
  intakeStatements.push(sql);
  if(sql==="BEGIN"){pendingWrites=[];return {rows:[]};}
  if(sql==="ROLLBACK"){pendingWrites=[];return {rows:[]};}
  if(sql==="COMMIT"){committedWrites.push(...pendingWrites);pendingWrites=[];return {rows:[]};}
  if(sql==="SELECT current_database() AS name")return {rows:[{name:"verion_coordination_test"}]};
  if(sql.startsWith("SELECT job_id FROM nevo_robinhood.protocol_fee_successor_proposals"))return {rows:committedWrites.length?[{job_id:t.jobId}]:[]};
  if(sql.startsWith("INSERT INTO")){
   assert.equal(params[0],t.jobId);pendingWrites.push(sql);
   if(pendingWrites.length===failAt)throw Error("synthetic SQL failure");
   return {rowCount:1};
  }
  if(sql.startsWith("SELECT ")&&!sql.includes("pg_advisory_xact_lock"))return journalClient(journal).query(sql,params);
  return {rows:[]};
 },release(){}};
 const intakePool={options:{connectionString:intakeUrl},connect:async()=>intakeClient};
 const intakeArgs={pool:intakePool,env:intakeEnv,pkg:freshPkg,owner:owner.address,observation:{...observation,block:145},now:1320};
 for(const failure of [1,2,3]){
  failAt=failure;
  assert.equal((await recordGenerationReviewIntake(intakeArgs)).status,"generation_intake_blocked");
  assert.equal(committedWrites.length,0);assert.equal(pendingWrites.length,0);
 }
 failAt=0;
 assert.equal((await recordGenerationReviewIntake({...intakeArgs,pkg})).status,"generation_intake_blocked");
 assert.equal(committedWrites.length,0);
 assert.equal((await recordGenerationReviewIntake({...intakeArgs,env:{...intakeEnv,NODE_ENV:"production"}})).status,"generation_intake_blocked");
 const intake=await recordGenerationReviewIntake(intakeArgs);
 assert.equal(intake.status,"generation_review_intake_recorded");assert.equal(intake.paymentAuthorized,false);assert.equal(intake.recoveryAuthorized,false);
 assert.equal(committedWrites.length,3);assert.ok(committedWrites[0].includes("successor_proposals"));assert.ok(committedWrites[1].includes("generation_cutovers"));assert.ok(committedWrites[2].includes("generation_authorizations"));
 assert.equal((await recordGenerationReviewIntake(intakeArgs)).status,"generation_intake_already_exists");assert.equal(committedWrites.length,3);

 const stored={job_id:t.jobId,generation:2,proof_digest:fresh.terms.proofDigest,voucher_digest:fresh.voucherDigest,package:freshPkg,verified_at:"1321",deadline:"1620",epoch:"5",state:"blocked_pending_worker_upgrade",successor_proof_digest:fresh.terms.proofDigest,successor_voucher_digest:fresh.voucherDigest};
 const storedClient=(r,db="verion_coordination_test")=>({query:async(sql,args)=>{
  if(sql==="SELECT current_database() AS name")return {rows:[{name:db}]};
  assert.ok(sql.startsWith("SELECT a.job_id"));assert.deepEqual(args,[t.jobId]);return {rows:r?[r]:[]};
 }});
 const readStored=(r,extra={})=>reviewStoredGenerationAuthorization({client:storedClient(r),jobId:t.jobId,owner:owner.address,now:1322,...extra});
 const storedReview=await readStored(stored);
 assert.equal(storedReview.status,"generation_authorization_reviewed_only");
 assert.equal(storedReview.proofDigest,fresh.terms.proofDigest);
 for(const k of ["paymentAuthorized","broadcast","retryAllowed","recoveryAuthorized"])assert.equal(storedReview[k],false);
 assert.equal(Object.hasOwn(storedReview,"package"),false);
 for(const patch of [{generation:1},{state:"active"},{verified_at:"1323"},{proof_digest:p.terms.proofDigest},{successor_voucher_digest:p.voucherDigest},{package:pkg},{package:{...freshPkg,ownerSignature:pkg.ownerSignature}}])assert.equal((await readStored({...stored,...patch})).status,"generation_authorization_blocked");
 assert.equal((await readStored(stored,{now:1620})).status,"generation_authorization_blocked");
 assert.equal((await readStored(stored,{owner:old.address})).status,"generation_authorization_blocked");
 assert.equal((await readStored(stored,{client:storedClient(stored,"railway")})).status,"generation_authorization_blocked");
 // The existing exact-envelope reviewer must bind to the successor, never
 // the expired generation. All keys and transaction data here are offline.
 const voucherSig=await verifier.signTypedData(nextTyped.domain,nextTyped.types,nextTyped.message);
 const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
 const tx={type:2,chainId:4663,to:d.routeAddress,data:abi.encodeFunctionData("settleWithFee",[nextTyped.message,voucherSig]),value:BigInt(t.feeWei),nonce:0,gasLimit:100000n,maxFeePerGas:10000000n,maxPriorityFeePerGas:1000000n,accessList:[]};
 const unsigned=Transaction.from(tx).unsignedSerialized;
 const envelopeObservation={canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,legacyGasDisabled:true,recipientAllowed:true,now:1322,chainId:4663,routeCodeHash:d.routeCodeHash,routerCodeHash:d.routerCodeHash,epoch:"5",gasWalletBalanceWei:"10020000000000",remainingRewardWei:t.rewardWei,nonce:0,pendingNonce:0,policyExpiresAt:2000,owner:owner.address,gasWallet:binding.gasWallet,vaultOperator:d.router,verifier:verifier.address,routeRouter:d.router,routeTreasury:d.treasury,routeFeeBps:20,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,feeWalletReviewDigest:id(fresh.identityMessage)};
 const envelopeArgs={client:storedClient(stored),jobId:t.jobId,owner:owner.address,now:1322,verifierSignature:voucherSig,unsigned,observation:envelopeObservation};
 const envelope=await reviewStoredGenerationEnvelope(envelopeArgs);
 assert.equal(envelope.status,"generation_envelope_reviewed_only");assert.equal(envelope.proofDigest,fresh.terms.proofDigest);assert.equal(envelope.envelopeDigest,keccak256(unsigned));
 assert.equal(envelope.maximumNetworkFeeWei,"1000000000000");assert.equal(envelope.feeWei,t.feeWei);
 // Journal adapter uses the same cryptographic verification, but only in
 // an explicitly isolated DB. No provider/signing API is invoked.
 const fixtureUrl="postgresql://fixture@127.0.0.1/verion_coordination_test";
 const fixtureEnv={NODE_ENV:"test",VERION_COORDINATION_TEST_ONLY:"true",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",VERION_COORDINATION_TEST_DATABASE_URL:fixtureUrl};
 const statements=[];let prior=false,inserted=0;
 const attemptClient={query:async(sql,params)=>{
  statements.push(sql);
  if(sql.startsWith("SELECT job_id FROM nevo_robinhood.protocol_fee_generation_attempts"))return {rows:prior?[{job_id:t.jobId}]:[]};
  if(sql.startsWith("INSERT INTO nevo_robinhood.protocol_fee_generation_attempts")){
   assert.equal(params[1],fresh.terms.proofDigest);assert.equal(params[2],fresh.voucherDigest);assert.equal(params[3],keccak256(unsigned));inserted++;return {rowCount:1};
  }
  if(sql.startsWith("SELECT a.job_id")||sql==="SELECT current_database() AS name")return storedClient(stored).query(sql,params);
  return {rows:[]};
 },release(){}};
 const attemptPool={options:{connectionString:fixtureUrl},connect:async()=>attemptClient};
 const claimArgs={...envelopeArgs,pool:attemptPool,env:fixtureEnv};
 const claimed=await recordGenerationReviewAttempt(claimArgs);
 assert.equal(claimed.status,"generation_review_attempt_recorded");assert.equal(claimed.broadcast,false);assert.equal(inserted,1);
 assert.ok(statements.indexOf("SELECT pg_advisory_xact_lock(4663,8135)")<statements.findIndex(x=>x.startsWith("INSERT INTO")));
 prior=true;
 assert.equal((await recordGenerationReviewAttempt(claimArgs)).status,"generation_attempt_requires_reconciliation");assert.equal(inserted,1);
 prior=false;
 assert.equal((await recordGenerationReviewAttempt({...claimArgs,verifierSignature:await verifier.signTypedData(typed.domain,typed.types,typed.message)})).status,"generation_attempt_blocked");assert.equal(inserted,1);
 assert.equal((await recordGenerationReviewAttempt({...claimArgs,env:{...fixtureEnv,NODE_ENV:"production"}})).status,"generation_attempt_blocked");assert.equal(inserted,1);
 // Encrypted handoff from the verifier to payment role. Disposable RSA key,
 // no signer or RPC call, no caller-supplied verifier signature on consumption.
 const keys=generateKeyPairSync("rsa",{modulusLength:3072,publicExponent:65537});
 const publicKey=keys.publicKey.export({type:"spki",format:"pem"}),privateKey=keys.privateKey.export({type:"pkcs8",format:"pem"});
 const keyDigest="0x"+createHash("sha256").update(keys.publicKey.export({type:"spki",format:"der"})).digest("hex");
 let packetRow=null,claims=0;
 const handoffClient={query:async(sql,params)=>{
  if(sql.startsWith("SELECT a.job_id")||sql==="SELECT current_database() AS name")return storedClient(stored).query(sql,params);
  if(sql.startsWith("SELECT package FROM"))return {rows:[{package:freshPkg}]};
  if(sql.startsWith("SELECT * FROM nevo_robinhood.protocol_fee_generation_vouchers"))return {rows:packetRow?[packetRow]:[]};
  if(sql.startsWith("SELECT job_id FROM nevo_robinhood.protocol_fee_generation_attempts"))return {rows:claims?[{job_id:t.jobId}]:[]};
  if(sql.startsWith("INSERT INTO nevo_robinhood.protocol_fee_generation_vouchers")){
   assert.equal(packetRow,null);
   packetRow={job_id:params[0],proof_digest:params[1],voucher_digest:params[2],key_digest:params[3],packet:params[4],issued_at:params[5]};return {rowCount:1};
  }
  if(sql.startsWith("INSERT INTO nevo_robinhood.protocol_fee_generation_attempts")){
   assert.equal(params[3],keccak256(unsigned));claims++;return {rowCount:1};
  }
  return {rows:[]};
 },release(){}};
 const handoffPool={options:{connectionString:fixtureUrl},connect:async()=>handoffClient};
 const handoffBase={pool:handoffPool,jobId:t.jobId,owner:owner.address,now:1322,keyDigest};
 const issueArgs={...handoffBase,env:{...fixtureEnv,STANDARD_PRIVY_HANDOFF_ROLE:"verifier"},publicKey,verifierSignature:voucherSig};
 const takeArgs={...handoffBase,env:{...fixtureEnv,STANDARD_PRIVY_HANDOFF_ROLE:"payment"},privateKey,quote:{gasLimit:"100000",maxFeePerGas:"10000000",maxPriorityFeePerGas:"1000000"},observation:envelopeObservation};
 assert.equal((await consumeGenerationReviewVoucher(takeArgs)).status,"generation_handoff_blocked");
 assert.equal((await storeGenerationReviewVoucher({...issueArgs,env:takeArgs.env})).status,"generation_handoff_blocked");
 assert.equal((await storeGenerationReviewVoucher({...issueArgs,verifierSignature:await verifier.signTypedData(typed.domain,typed.types,typed.message)})).status,"generation_handoff_blocked");
 const issued=await storeGenerationReviewVoucher(issueArgs);
 assert.equal(issued.status,"generation_review_voucher_stored");assert.equal(Object.hasOwn(issued,"packet"),false);assert.equal(packetRow.packet.ciphertext.length,512);
 assert.equal((await consumeGenerationReviewVoucher({...takeArgs,env:issueArgs.env})).status,"generation_handoff_blocked");
 assert.equal((await consumeGenerationReviewVoucher({...takeArgs,keyDigest:"0x"+"22".repeat(32)})).status,"generation_handoff_blocked");
 assert.equal((await consumeGenerationReviewVoucher({...takeArgs,quote:{...takeArgs.quote,maxFeePerGas:"100000001"}})).status,"generation_attempt_blocked");
 assert.equal(claims,0);
 assert.equal((await consumeGenerationReviewVoucher(takeArgs)).status,"generation_review_attempt_recorded");
 assert.equal((await consumeGenerationReviewVoucher(takeArgs)).status,"generation_attempt_requires_reconciliation");assert.equal(claims,1);

 // Receipt review reuses actual historical proofs. No hash is never treated
 // as permission to resubmit; wrong-generation hashes and RPCs fail closed.
 const receiptClaim={job_id:t.jobId,generation:2,proof_digest:fresh.terms.proofDigest,voucher_digest:fresh.voucherDigest,envelope_digest:keccak256(unsigned),gas_wallet:binding.gasWallet,nonce:"0",maximum_network_fee_wei:envelope.maximumNetworkFeeWei,transaction_value_wei:t.feeWei,prepared_at:"1322"};
 const h={job_id:t.jobId,tx_hash:"0x"+"42".repeat(32),envelope_digest:receiptClaim.envelope_digest};
 const receiptRows={jobs:journal.jobs,protocol_fee_generation_attempts:receiptClaim,protocol_fee_generation_authorizations:stored,protocol_fee_generation_hashes:null};
 const receiptClient=records=>({query:async(sql,params)=>{
  if(sql==="SELECT current_database() AS name")return {rows:[{name:"verion_coordination_test"}]};
  return journalClient(records).query(sql,params);
 }});
 let rpcReads=0;
 const readProvider={getNetwork:async()=>{rpcReads++;return {chainId:4663n}},getTransaction:async()=>{rpcReads++;return null}};
 const reviewReceipt=(records,provider=readProvider)=>reviewGenerationReceipt({client:receiptClient(records),provider,jobId:t.jobId,owner:owner.address});
 const missingHash=await reviewReceipt(receiptRows);
 assert.equal(missingHash.status,"hash_unresolved");assert.equal(missingHash.retryAllowed,false);assert.equal(rpcReads,0);
 assert.equal((await reviewReceipt({...receiptRows,protocol_fee_generation_hashes:h})).status,"receipt_unresolved");assert.equal(rpcReads,2);
 assert.equal((await reviewReceipt({...receiptRows,protocol_fee_generation_hashes:{...h,envelope_digest:p.voucherDigest}})).status,"generation_receipt_blocked");
 assert.equal((await reviewReceipt({...receiptRows,protocol_fee_generation_attempts:{...receiptClaim,proof_digest:p.terms.proofDigest}})).status,"generation_receipt_blocked");
 assert.equal((await reviewReceipt({...receiptRows,protocol_fee_generation_authorizations:{...stored,package:pkg}})).status,"generation_receipt_blocked");
 assert.equal((await reviewReceipt({...receiptRows,protocol_fee_generation_hashes:h},{getNetwork:async()=>({chainId:1n})})).status,"fee_journal_recovery_blocked");
 const receiptStatements=[];const missingClient={query:async(sql,params)=>{
  receiptStatements.push(sql);
  if(sql.startsWith("SELECT ")&&!sql.includes("pg_advisory_xact_lock"))return receiptClient(receiptRows).query(sql,params);
  return {rows:[]};
 },release(){}};
 const accountingArgs={pool:{options:{connectionString:fixtureUrl},connect:async()=>missingClient},provider:readProvider,jobId:t.jobId,owner:owner.address,env:fixtureEnv};
 assert.equal((await reconcileGenerationAccountingReview(accountingArgs)).status,"hash_unresolved");
 assert.ok(receiptStatements.includes("ROLLBACK"));assert.ok(!receiptStatements.some(x=>x.startsWith("INSERT")));
 assert.equal((await reconcileGenerationAccountingReview({...accountingArgs,env:{...fixtureEnv,NODE_ENV:"production"}})).status,"generation_receipt_blocked");


 for(const k of ["paymentAuthorized","broadcast","retryAllowed","recoveryAuthorized","executionReady"])assert.equal(envelope[k],false);
 for(const k of ["unsigned","signature","package"])assert.equal(Object.hasOwn(envelope,k),false);
 for(const patch of [{verifierSignature:await verifier.signTypedData(typed.domain,typed.types,typed.message)},{observation:{...envelopeObservation,feeWalletReviewDigest:id(p.identityMessage)}},{observation:{...envelopeObservation,epoch:"4"}},{observation:{...envelopeObservation,pendingNonce:1}},{unsigned:Transaction.from({...tx,value:0n}).unsignedSerialized},{unsigned:Transaction.from({...tx,maxFeePerGas:100000001n}).unsignedSerialized},{now:1585,observation:{...envelopeObservation,now:1585}}])assert.equal((await reviewStoredGenerationEnvelope({...envelopeArgs,...patch})).status,"generation_envelope_blocked");


 for(const [table,patch] of [["jobs",{approved:true}],["jobs",{result_digest:"wrong"}],["native_job_evidence",{authorized:true}],["native_job_evidence",{state:"pending"}],["protocol_fee_reservations",{max_total_wei:"1"}],["protocol_fee_reservations",{policy_digest:"wrong"}],["protocol_fee_wallet_reviews",{owner_signature:pkg.ownerSignature}]]){
  assert.equal((await fromJournal({...journal,[table]:{...journal[table],...patch}})).status,"fee_successor_package_blocked");
 }
 assert.equal((await fromJournal({...journal,native_job_evidence:null})).status,"fee_successor_package_blocked");

 for(const patch of [{pkg},{owner:old.address},{now:1340},{observation:{...observation,confirmedTimestamp:1299}},{observation:{...observation,proofDigest:fresh.terms.proofDigest}},{observation:{...observation,counts:{...observation.counts,protocol_fee_attempts:1}}},{observation:{...observation,noncePending:1}},{previous:{...previous,review:{...previous.review,signature:pkg.ownerSignature}}},{pkg:{...freshPkg,ownerSignature:pkg.ownerSignature}},{pkg:{...freshPkg,approval:{...freshPkg.approval,signature:pkg.approval.signature}}}])assert.equal(reviewFeeSuccessorPackage({...reviewArgs,...patch}).status,"fee_successor_package_blocked");

 let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};
 const url="postgresql://fixture@postgres-f-so.railway.internal/railway",operatorEnv={VERION_PROTOCOL_FEE_OPERATOR_ENABLED:"true",VERION_PROTOCOL_FEE_OPERATOR_ACK:"exact-job-operator-v1",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_HANDOFF_ROLE:"payment",RAILWAY_SERVICE_NAME:"nevocops-payment-worker",ROBINHOOD_DATABASE_URL:url,ROUTER_TEST_OWNER:owner.address};
 const operator={pkg,env:operatorEnv,clock:()=>1000000,pool:{options:{connectionString:url},connect:fail},provider:{getNetwork:fail,broadcastTransaction:fail}};
 assert.equal((await runFeeOperator({...operator,mode:"verify"})).status,"fee_operator_package_verified");
 for(const mode of ["reserve","issue","execute","account"])assert.equal((await runFeeOperator({...operator,mode})).status,"fee_operator_blocked");
 for(const patch of [{SETTLEMENT_PAUSED:"false"},{VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"},{RAILWAY_SERVICE_NAME:"nevocops-job-worker"},{ROUTER_VERIFIER_PRIVATE_KEY:"fixture"},{VERION_PROTOCOL_FEE_OPERATOR_ENABLED:"false"}])assert.equal((await runFeeOperator({...operator,mode:"verify",env:{...operatorEnv,...patch}})).status,"fee_operator_blocked");
 const short=await runFeeOperator({...operator,mode:"reserve",clock:()=>1181000,env:{...operatorEnv,VERION_PROTOCOL_FEE_OPERATOR_ACTION:"reserve"}});
 assert.equal(short.status,"fee_operator_blocked");assert.equal(calls,0);
 for(const patch of [{nonce:1},{gasWalletBalanceWei:0n},{now:1001},{candidate:{...candidate,typed:{...typed,digest:"0x"+"33".repeat(32)}}},{binding:{...binding,walletId:"other"}}])assert.throws(()=>buildFeeAuthorizationPreview({...args,...patch}));
});
