import test from "node:test";
import {generateKeyPairSync,verify} from "node:crypto";
import {canonicalPrivyRequest} from "./standard-privy-auth-transport.mjs";
import {reviewQuotedFeeJournal} from "./protocol-fee-quote-review.mjs";
import {rehearseFeeWorker} from "./protocol-fee-worker-rehearsal.mjs";
import {reconcileJournaledFeeAccounting} from "./protocol-fee-accounting.mjs";
import {classifyFeeRecovery} from "./protocol-fee-recovery-inspection.mjs";
import {rehearseAuthenticatedFeeEnvelope} from "./protocol-fee-authenticated-envelope.mjs";
import assert from "node:assert/strict";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {Wallet,Transaction,Interface,keccak256} from "ethers";
import {routerTypedData} from "./router-settlement.mjs";
import {protocolFeeConsentMessage,verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {feeWalletReviewMessage,verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {writeFeeReservationRecords,prepareAtomicFeeIdentity} from "./protocol-fee-reservation.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {reviewJournaledFeeExecution} from "./protocol-fee-execution-review.mjs";
import {rehearseFeeSigning} from "./protocol-fee-signing-fixture.mjs";
const h=n=>"0x"+n.repeat(32);
test("immutable fee wallet journal persists owner proof, rejects duplicate identities and survives restart",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;assert.ok(url);
 const pool=new pg.Pool({connectionString:url,max:2});
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"};
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),legacyGas=Wallet.createRandom();
 const legacy={walletId:"legacy-wallet",policyId:"legacy-policy",signerId:"legacy-signer",gasWallet:legacyGas.address};
 const jobId="81000000-0000-4000-8000-000000000201",otherId="81000000-0000-4000-8000-000000000202";
 const binding={jobId,agentId:"2",owner:owner.address,gasWallet:gas.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:"10000000000000",feeWei:"20000000000",appId:"app",walletId:"fee-wallet",policyId:"fee-policy",signerId:"fee-signer",policyOwnerId:"admin",policyDigest:h("ab"),walletDigest:h("cd")};
 try{
 await initializeRobinhoodSchema(pool,env);
 for(const f of ["protocol-fee-execution-journal.sql","protocol-fee-wallet-reviews.sql"])await pool.query(await readFile(new URL("./"+f,import.meta.url),"utf8"));
 for(const id of [jobId,otherId])await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,2,1,$2,$3)",[id,binding.rewardWei,{type:"chain_snapshot"}]);
 const signed=await owner.signMessage(feeWalletReviewMessage({binding,legacy,expiresAt:1240}));
 const proof=verifyFeeWalletReview({binding,legacy,signature:signed,now:1000,expiresAt:1240});
 const insert="INSERT INTO nevo_robinhood.protocol_fee_wallet_reviews(job_id,agent_id,binding,legacy_identity,review_digest,owner_signature,reviewed_at,expires_at,provider_block) VALUES($1,2,$2,$3,$4,$5,1000,1240,123)";
 await pool.query(insert,[jobId,proof.binding,legacy,proof.reviewDigest,signed.toLowerCase()]);
 const recovered=await readJournaledFeeIdentity({client:pool,jobId});assert.equal(recovered.reviewDigest,proof.reviewDigest);assert.equal(recovered.paymentAuthorized,false);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.protocol_fee_wallet_reviews SET expires_at=1241 WHERE job_id=$1",[jobId]),/immutable/);
 await assert.rejects(pool.query(insert,[otherId,{...proof.binding,jobId:otherId},legacy,h("ee"),signed.toLowerCase()]),/duplicate key/);
 await assert.rejects(reviewJournaledFeeExecution({client:pool,jobId}),/envelope rejected/);
 await initializeRobinhoodSchema(pool,env);
 assert.equal((await readJournaledFeeIdentity({client:pool,jobId})).reviewDigest,proof.reviewDigest);
 // Real owner and verifier signatures, disposable CI wallet and database.
 // No provider signing request or mainnet submission.
 const verifier=Wallet.createRandom(),evidenceDigest=h("ef"),epoch="3",deadline=1200,now=1050;
 const consent={chainId:4663,owner:binding.owner,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,verifier:verifier.address,gasWallet:binding.gasWallet,jobId,payer:"2",worker:"1",rewardWei:binding.rewardWei,maxGasWei:"10000000000000",expiresAt:1300};
 const feeTerms={routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasuryAddress:d.treasury,feeBps:20,feeWei:binding.feeWei,maxTotalWei:"20020000000000"};
 const feeEnv={VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash};
 const auth={binding:proof.binding,consent,epoch,evidenceDigest,feeTerms,env:feeEnv,now};
 const ownerSignature=await owner.signMessage(protocolFeeConsentMessage(auth));
 const exact=verifyProtocolFeeConsent({...auth,signature:ownerSignature});
 const job={id:jobId,payer_agent:"2",worker_agent:"1",reward_wei:binding.rewardWei,result_digest:evidenceDigest.slice(2)};
 const typed=routerTypedData({routerAddress:d.router,job,epoch,deadline});
 const signature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
 const data=abi.encodeFunctionData("settleWithFee",[typed.message,signature]);
 const tx={type:2,chainId:4663,to:d.routeAddress,value:BigInt(binding.feeWei),nonce:7,gasLimit:200000n,maxFeePerGas:20000000n,maxPriorityFeePerGas:1000000n,data,accessList:[]};
 const unsigned=Transaction.from(tx).unsignedSerialized;
 const obs={canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,legacyGasDisabled:true,recipientAllowed:true,now,chainId:4663,routeCodeHash:d.routeCodeHash,routerCodeHash:d.routerCodeHash,epoch,gasWalletBalanceWei:"100000000000000",remainingRewardWei:binding.rewardWei,nonce:7,pendingNonce:7,policyExpiresAt:1300,owner:binding.owner,gasWallet:binding.gasWallet,vaultOperator:d.router,verifier:verifier.address,routeRouter:d.router,routeTreasury:d.treasury,routeFeeBps:20,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,feeWalletReviewDigest:proof.reviewDigest};
 await pool.query("UPDATE nevo_robinhood.jobs SET result=$2 WHERE id=$1",[jobId,{digest:job.result_digest,paymentAuthorized:false}]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence) VALUES($1,'chain_snapshot',$2,$3)",[jobId,job.result_digest,{state:"evidence_verified",resultDigest:job.result_digest,taskType:"chain_snapshot",paymentAuthorized:false}]);
 // Concurrent identical reservation attempts must not create two durable rows.
 const reserveFixture=()=>pool.query("INSERT INTO nevo_robinhood.protocol_fee_reservations(job_id,proof_digest,voucher_digest,evidence_digest,consent,fee_terms,owner_signature,epoch,gas_wallet,policy_digest,wallet_digest,reward_wei,fee_wei,max_gas_wei,max_total_wei,reserved_at,deadline) VALUES($1,$2,$3,$4,$5,$6,$7,3,$8,$9,$10,$11,$12,$13,$14,1010,1200)",[jobId,exact.proofDigest,typed.digest,evidenceDigest,consent,feeTerms,ownerSignature.toLowerCase(),gas.address.toLowerCase(),binding.policyDigest,binding.walletDigest,binding.rewardWei,binding.feeWei,consent.maxGasWei,feeTerms.maxTotalWei]);
 const outcomes=await Promise.allSettled([reserveFixture(),reserveFixture()]);
 assert.equal(outcomes.filter(x=>x.status==="fulfilled").length,1);
 assert.equal(outcomes.filter(x=>x.status==="rejected").length,1);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[jobId])).rows[0].n,1);
 const client=await pool.connect();
 try{
 await client.query("BEGIN");await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const args={client,jobId,authorization:{now},verifierSignature:signature,deadline,unsigned,observation:obs};
 const reviewed=await reviewJournaledFeeExecution(args);
 assert.equal(reviewed.status,"fee_envelope_candidate_reviewed");assert.equal(reviewed.broadcast,false);assert.equal(reviewed.executionReady,false);assert.equal(reviewed.envelopeDigest,keccak256(unsigned));
 const quote={status:"exact_fee_quote_observed",jobId,quoteIsPointInTime:true,paymentAuthorized:false,broadcast:false,executionReady:false,block:123,blockHash:h("71"),nonce:tx.nonce,proofDigest:reviewed.proofDigest,voucherDigest:typed.digest,envelopeDigest:reviewed.envelopeDigest,feeWei:reviewed.feeWei,gasLimit:String(tx.gasLimit),maxFeePerGas:String(tx.maxFeePerGas),maxPriorityFeePerGas:String(tx.maxPriorityFeePerGas),maximumNetworkFeeWei:reviewed.maximumNetworkFeeWei,maximumWalletDebitWei:reviewed.maximumWalletDebitWei};
 const quoteArgs={client,jobId,quote,observation:{...obs,block:quote.block,blockHash:quote.blockHash},verifierSignature:signature};
 const bound=await reviewQuotedFeeJournal(quoteArgs);
 assert.equal(bound.status,"exact_quote_journal_reviewed");assert.equal(bound.envelopeDigest,reviewed.envelopeDigest);assert.equal(bound.attemptAlreadyJournaled,false);
 for(const change of [{gasLimit:"1"},{maxFeePerGas:"1"},{feeWei:"20000000001"},{proofDigest:h("99")},{voucherDigest:h("99")},{envelopeDigest:h("99")},{block:124},{nonce:8}])await assert.rejects(reviewQuotedFeeJournal({...quoteArgs,quote:{...quote,...change}}));
 assert.equal((await client.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId])).rows[0].n,0);

 for(const change of [{unsigned:Transaction.from({...tx,value:tx.value+1n}).unsignedSerialized},{unsigned:Transaction.from({...tx,to:d.router}).unsignedSerialized},{unsigned:Transaction.from({...tx,nonce:8}).unsignedSerialized},{observation:{...obs,policyDigest:h("99")}},{observation:{...obs,recipientAllowed:false}},{observation:{...obs,pendingNonce:8}}]){
 await assert.rejects(reviewJournaledFeeExecution({...args,...change}));
 }
 await client.query("INSERT INTO nevo_robinhood.protocol_fee_attempts(job_id,gas_wallet,nonce,envelope_digest,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,7,$3,$4,$5,1050)",[jobId,gas.address.toLowerCase(),reviewed.envelopeDigest,reviewed.maximumNetworkFeeWei,binding.feeWei]);
 assert.equal((await reviewJournaledFeeExecution(args)).status,"fee_attempt_already_journaled");
 const signingArgs={...args,fixtureKey:gas.privateKey,env:{ROBINHOOD_DATABASE_URL:url,VERION_PROTOCOL_FEE_SIGNING_FIXTURE:"isolated-ci-only",SETTLEMENT_PAUSED:"true"}};
 const signedFixture=await rehearseFeeSigning(signingArgs);
 assert.equal(signedFixture.status,"isolated_fee_signing_verified");
 assert.equal(signedFixture.signatureVerified,true);
 assert.equal(signedFixture.broadcast,false);
 assert.equal(signedFixture.paymentAuthorized,false);
 assert.equal(signedFixture.feeWei,binding.feeWei);
 assert.equal(signedFixture.envelopeDigest,keccak256(unsigned));
 assert.equal(Object.hasOwn(signedFixture,"raw"),false);
 // Authenticate the exact immutable request using a disposable P-256 key.
 // Mock the provider in-process; do not connect to Privy or a blockchain.
 const fixtureAuthKey=generateKeyPairSync("ec",{namedCurve:"prime256v1"}).privateKey.export({format:"der",type:"pkcs8"}).toString("base64");
 let transportCalls=0;
 const mock=async req=>{
  transportCalls++;
  assert.equal(req.url,"https://api.privy.io/v1/wallets/"+binding.walletId+"/rpc");
  assert.equal(req.method,"POST");assert.equal(req.body.method,"eth_signTransaction");
  assert.equal(req.headers["privy-app-id"],binding.appId);
  assert.equal(req.headers["privy-request-expiry"],"1015000");
  assert.match(req.headers["privy-idempotency-key"],/^[0-9a-f]{64}$/);
  assert.equal(req.fixtureSecret,"fixture-ephemeral");
  assert.ok(verify("sha256",Buffer.from(canonicalPrivyRequest({version:1,method:req.method,url:req.url,body:req.body,headers:req.headers})),req.publicKey,Buffer.from(req.authorizationSignature,"base64")));
  const p=req.body.params.transaction;
  const reconstructed={type:p.type,chainId:p.chain_id,to:p.to,data:p.data,value:BigInt(p.value),nonce:Number(BigInt(p.nonce)),gasLimit:BigInt(p.gas_limit),maxFeePerGas:BigInt(p.max_fee_per_gas),maxPriorityFeePerGas:BigInt(p.max_priority_fee_per_gas),accessList:[]};
  assert.equal(Transaction.from(reconstructed).unsignedSerialized,unsigned);
  return {httpStatus:200,body:{method:"eth_signTransaction",data:{signed_transaction:await gas.signTransaction(reconstructed)}}};
 };
 const transportArgs={...args,fixtureAuthKey,fixtureSecret:"fixture-ephemeral",fixtureTransport:mock,clock:()=>1000000,env:{ROBINHOOD_DATABASE_URL:url,VERION_PROTOCOL_FEE_AUTH_FIXTURE:"isolated-ci-only",SETTLEMENT_PAUSED:"true"}};
 const authResult=await rehearseAuthenticatedFeeEnvelope(transportArgs);
 assert.equal(authResult.status,"isolated_authenticated_fee_envelope_verified");
 assert.equal(authResult.envelopeDigest,reviewed.envelopeDigest);
 assert.equal(authResult.signatureVerified,true);assert.equal(authResult.broadcast,false);assert.equal(authResult.paymentAuthorized,false);
 assert.equal(authResult.transportMode,"in_process_fixture");assert.equal(Object.hasOwn(authResult,"raw"),false);
 assert.equal(transportCalls,1);
 for(const patch of [{env:{...transportArgs.env,VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"}},{env:{...transportArgs.env,VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY:"production-placeholder"}},{env:{...transportArgs.env,ROBINHOOD_DATABASE_URL:"postgresql://localhost/production"}},{unsigned:Transaction.from({...tx,value:tx.value+1n}).unsignedSerialized},{unsigned:Transaction.from({...tx,nonce:8}).unsignedSerialized}]){
  await assert.rejects(rehearseAuthenticatedFeeEnvelope({...transportArgs,...patch}));
 }
 assert.equal(transportCalls,1);
 await assert.rejects(rehearseAuthenticatedFeeEnvelope({...transportArgs,fixtureTransport:async()=>({httpStatus:400,body:{code:"policy_violation"}})}));
 await assert.rejects(rehearseAuthenticatedFeeEnvelope({...transportArgs,fixtureTransport:async()=>({httpStatus:200,body:{method:"eth_signTransaction",data:{signed_transaction:await legacyGas.signTransaction(tx)}}})}));
 await assert.rejects(rehearseAuthenticatedFeeEnvelope({...transportArgs,fixtureTransport:async()=>({httpStatus:200,body:{method:"eth_signTransaction",data:{signed_transaction:await gas.signTransaction({...tx,value:tx.value+1n})}}})}));

 await assert.rejects(rehearseFeeSigning({...signingArgs,fixtureKey:legacyGas.privateKey}));
 await assert.rejects(rehearseFeeSigning({...signingArgs,env:{...signingArgs.env,VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"}}));
 await assert.rejects(rehearseFeeSigning({...signingArgs,unsigned:Transaction.from({...tx,value:tx.value+1n}).unsignedSerialized}));
 await assert.rejects(rehearseFeeSigning({...signingArgs,env:{...signingArgs.env,ROBINHOOD_DATABASE_URL:"postgresql://localhost/production"}}));
 await assert.rejects(reviewJournaledFeeExecution({...args,unsigned:Transaction.from({...tx,maxFeePerGas:21000000n}).unsignedSerialized}));
 await client.query("COMMIT");
 }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=$1",[jobId])).rows[0].n,0);
 console.log("PASS integrated fee wallet, owner consent, verifier voucher, immutable envelope and no broadcast");

 }finally{await pool.end();}
});

for(const responseLost of [true,false])test("atomic persistence and one-shot worker: "+(responseLost?"lost response":"verified durable hash"),async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;
 assert.ok(url);
 const u=new URL(url);assert.ok(["localhost","127.0.0.1"].includes(u.hostname));assert.equal(u.pathname,"/verion_fee_ci");
 const pool=new pg.Pool({connectionString:url,max:2});
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),old=Wallet.createRandom(),verifier=Wallet.createRandom();
 const suffix=responseLost?"lost":"ok";
 const jobId=responseLost?"81000000-0000-4000-8000-000000000301":"81000000-0000-4000-8000-000000000302",rewardWei="10000000000000",feeWei="20000000000",now=1000,expiresAt=1240,deadline=1200,epoch="3",evidenceDigest=h("31");
 const legacy={walletId:"atomic-old-wallet-"+suffix,policyId:"atomic-old-policy-"+suffix,signerId:"atomic-old-signer-"+suffix,gasWallet:old.address.toLowerCase()};
 const binding={jobId,agentId:"2",owner:owner.address,gasWallet:gas.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei,feeWei,appId:"atomic-app",walletId:"atomic-fee-wallet-"+suffix,policyId:"atomic-fee-policy-"+suffix,signerId:"atomic-fee-signer-"+suffix,policyOwnerId:"atomic-admin",policyDigest:h("32"),walletDigest:h("33")};
 const previous={...legacy,provider:"privy",owner:owner.address,appId:binding.appId,policyOwnerId:binding.policyOwnerId};
 const ownerReview={binding,legacy,expiresAt,signature:await owner.signMessage(feeWalletReviewMessage({binding,legacy,expiresAt}))};
 const job={id:jobId,payer_agent:"2",worker_agent:"1",reward_wei:rewardWei,result_digest:evidenceDigest.slice(2)};
 const identity=prepareAtomicFeeIdentity({job,previous,sessionOwner:owner.address,ownerReview,now});
 const consent={chainId:4663,owner:binding.owner,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,verifier:verifier.address,gasWallet:binding.gasWallet,jobId,payer:"2",worker:"1",rewardWei,maxGasWei:"10000000000000",expiresAt:1300};
 const feeTerms={routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasuryAddress:d.treasury,feeBps:20,feeWei,maxTotalWei:"20020000000000"};
 const env={VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash};
 const auth={binding:identity.binding,consent,epoch,evidenceDigest,feeTerms,env,now};
 const ownerSignature=await owner.signMessage(protocolFeeConsentMessage(auth)),proof=verifyProtocolFeeConsent({...auth,signature:ownerSignature});
 const typed=routerTypedData({routerAddress:d.router,job,epoch,deadline});
 const reviewValues=[jobId,"2",identity.binding,identity.legacy,identity.reviewDigest,ownerReview.signature.toLowerCase(),now,expiresAt,123];
 const reservationValues=[jobId,proof.proofDigest,typed.digest,evidenceDigest,consent,feeTerms,ownerSignature.toLowerCase(),epoch,gas.address.toLowerCase(),binding.policyDigest,binding.walletDigest,rewardWei,feeWei,consent.maxGasWei,proof.maxTotalWei,now,deadline];
 const count=async client=>(await client.query("SELECT (SELECT count(*)::int FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE job_id=$1) AS reviews,(SELECT count(*)::int FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1) AS reservations",[jobId])).rows[0];
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 for(const file of ["protocol-fee-execution-journal.sql","protocol-fee-wallet-reviews.sql"])await pool.query(await readFile(new URL("./"+file,import.meta.url),"utf8"));
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result) VALUES($1,2,1,$2,$3,$4)",[jobId,rewardWei,{type:"chain_snapshot"},{digest:job.result_digest,paymentAuthorized:false}]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence) VALUES($1,'chain_snapshot',$2,$3)",[jobId,job.result_digest,{state:"evidence_verified",resultDigest:job.result_digest,taskType:"chain_snapshot",paymentAuthorized:false}]);
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const bad=[...reservationValues];bad[12]="20000000001";
 await assert.rejects(writeFeeReservationRecords({client:c,reviewValues,reservationValues:bad}),/scope mismatch|check constraint/i);
 assert.deepEqual(await count(c),{reviews:0,reservations:0});
 await c.query("COMMIT");
 assert.deepEqual(await count(pool),{reviews:0,reservations:0});
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await writeFeeReservationRecords({client:c,reviewValues,reservationValues});
 assert.deepEqual(await count(c),{reviews:1,reservations:1});
 await c.query("ROLLBACK");
 assert.deepEqual(await count(pool),{reviews:0,reservations:0});
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await writeFeeReservationRecords({client:c,reviewValues,reservationValues});
 await c.query("COMMIT");
 assert.deepEqual(await count(pool),{reviews:1,reservations:1});
 assert.equal((await readJournaledFeeIdentity({client:pool,jobId})).reviewDigest,identity.reviewDigest);
 }finally{await c.query("ROLLBACK").catch(()=>{});c.release();}
 // A separate committed journal is the starting point for concurrent worker
 // invocations. Only one may cross the one-shot fence, even on lost response.
 const verifierSignature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
 const tx={type:2,chainId:4663,to:d.routeAddress,value:BigInt(feeWei),nonce:7,gasLimit:200000n,maxFeePerGas:20000000n,maxPriorityFeePerGas:1000000n,data:abi.encodeFunctionData("settleWithFee",[typed.message,verifierSignature]),accessList:[]};
 const unsigned=Transaction.from(tx).unsignedSerialized;
 const observation={canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,legacyGasDisabled:true,recipientAllowed:true,now,chainId:4663,routeCodeHash:d.routeCodeHash,routerCodeHash:d.routerCodeHash,epoch,gasWalletBalanceWei:"100000000000000",remainingRewardWei:rewardWei,nonce:7,pendingNonce:7,policyExpiresAt:1300,owner:binding.owner,gasWallet:binding.gasWallet,vaultOperator:d.router,verifier:verifier.address,routeRouter:d.router,routeTreasury:d.treasury,routeFeeBps:20,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,feeWalletReviewDigest:identity.reviewDigest};
 const fixtureAuthKey=generateKeyPairSync("ec",{namedCurve:"prime256v1"}).privateKey.export({format:"der",type:"pkcs8"}).toString("base64");
 let calls=0;
 const args={pool,jobId,authorization:{now},verifierSignature,deadline,unsigned,observation,fixtureAuthKey,fixtureSecret:"fixture-worker",clock:()=>1000000,env:{ROBINHOOD_DATABASE_URL:url,VERION_PROTOCOL_FEE_WORKER_FIXTURE:"isolated-ci-only",VERION_PROTOCOL_FEE_AUTH_FIXTURE:"isolated-ci-only",SETTLEMENT_PAUSED:"true"},fixtureTransport:async()=>{
  calls++;
  if(responseLost)throw Error("simulated response loss after signing request");
  return {httpStatus:200,body:{method:"eth_signTransaction",data:{signed_transaction:await gas.signTransaction(tx)}}};
 }};
 const blocked=await rehearseFeeWorker({...args,env:{...args.env,VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"}});
 assert.equal(blocked.status,"disabled");assert.equal(calls,0);
 const outcomes=await Promise.all([rehearseFeeWorker(args),rehearseFeeWorker(args)]);
 if(responseLost)assert.deepEqual(outcomes.map(x=>x.status).sort(),["attempt_response_unknown_manual_review","existing_attempt_manual_review"]);
 else{
  assert.equal(outcomes.filter(x=>x.status==="isolated_worker_hash_journaled").length,1);
  assert.equal(outcomes.filter(x=>["existing_attempt_manual_review","existing_hash_receipt_review"].includes(x.status)).length,1);
 }
 assert.equal(calls,1);
 const restarted=await rehearseFeeWorker(args);
 assert.equal(restarted.status,responseLost?"existing_attempt_manual_review":"existing_hash_receipt_review");assert.equal(calls,1);
 const {rows:[attempt]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId]);
 const {rows:[reservation]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[jobId]);
 assert.equal(attempt.envelope_digest,keccak256(unsigned));
 const {rows:[hashRecord]}=await pool.query("SELECT * FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=$1",[jobId]);
 if(responseLost)assert.equal(hashRecord,undefined);
 else{assert.equal(hashRecord.tx_hash,Transaction.from(await gas.signTransaction(tx)).hash);assert.equal(outcomes.find(x=>x.hashDurable)?.txHash,hashRecord.tx_hash);}
 const recovery=classifyFeeRecovery({reservation,attempt,hashRecord,settled:false,chainTimestamp:now});
 assert.equal(recovery.status,responseLost?"attempt_hash_unknown_manual_reconciliation":"canonical_receipt_review_required");
 assert.equal(recovery.retryAllowed,false);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=$1",[jobId])).rows[0].n,responseLost?0:1);
 assert.deepEqual(await count(pool),{reviews:1,reservations:1});
 // Run the actual locked accounting entrypoint against the worker journal.
 // No receipt or fewer than 12 confirmations must leave every ledger unchanged.
 const accountingEnv={ROBINHOOD_DATABASE_URL:url,VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED:"true",VERION_PROTOCOL_FEE_ACCOUNTING_ACK:"canonical-paid-route-receipt-v1",VERION_PROTOCOL_FEE_ACCOUNTING_JOB_ID:jobId,VERION_PROTOCOL_FEE_ACCOUNTING_PROOF_DIGEST:proof.proofDigest,VERION_PROTOCOL_FEE_POLICY_ID:binding.policyId,STANDARD_PRIVY_TEST_POLICY_ID:legacy.policyId,STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",SETTLEMENT_PAUSED:"true"};
 const ledgerCounts=async()=>{
 const {rows:[r]}=await pool.query("SELECT (SELECT status FROM nevo_robinhood.jobs WHERE id=$1) AS status,(SELECT count(*)::int FROM nevo_robinhood.protocol_fee_outcomes WHERE job_id=$1) AS outcomes,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1) AS payments,(SELECT count(*)::int FROM nevo_robinhood.protocol_fee_receipt_links WHERE job_id=$1) AS links",[jobId]);
 return r;
 };
 const empty={status:"pending",outcomes:0,payments:0,links:0};
 assert.deepEqual(await ledgerCounts(),empty);
 const provider={getNetwork:async()=>({chainId:4663n}),getTransaction:async()=>null};
 const missing=await reconcileJournaledFeeAccounting({pool,provider,env:accountingEnv});
 assert.equal(missing.status,responseLost?"hash_unresolved":"receipt_unresolved");assert.equal(missing.accountingUpdated,false);
 assert.deepEqual(await ledgerCounts(),empty);
 if(!responseLost){
  const signed=Transaction.from(await gas.signTransaction(tx)),blockNumber=d.deploymentBlock+100,blockHash=h("55"),headHash=h("56");
  const mined={hash:signed.hash,chainId:signed.chainId,type:signed.type,from:signed.from,to:signed.to,nonce:signed.nonce,value:signed.value,accessList:signed.accessList,gasLimit:signed.gasLimit,maxFeePerGas:signed.maxFeePerGas,maxPriorityFeePerGas:signed.maxPriorityFeePerGas,data:signed.data,blockNumber,blockHash};
  const receipt={hash:signed.hash,from:signed.from,to:signed.to,blockNumber,blockHash,status:1,logs:[]};
  const chain={getNetwork:provider.getNetwork,getTransaction:async()=>mined,getTransactionReceipt:async()=>receipt,getBlock:async n=>n==="latest"?{number:blockNumber+3,hash:headHash,timestamp:now+4}:{number:blockNumber,hash:blockHash,timestamp:now+1}};
  const pending=await reconcileJournaledFeeAccounting({pool,provider:chain,env:accountingEnv});
  assert.equal(pending.status,"receipt_unconfirmed");assert.equal(pending.accountingUpdated,false);
  const drift=await reconcileJournaledFeeAccounting({pool,provider:{...chain,getTransaction:async()=>({...mined,value:mined.value+1n})},env:accountingEnv});
  assert.equal(drift.status,"fee_journal_recovery_blocked");assert.equal(drift.accountingUpdated,false);
  assert.deepEqual(await ledgerCounts(),empty);
 }
 console.log("PASS worker journal to locked receipt accounting "+suffix+": no false completion");
 console.log("PASS concurrent one-shot worker "+suffix+": no retry or broadcast");
 }finally{await pool.end();}
});
