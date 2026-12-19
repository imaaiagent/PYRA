import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,Interface,Transaction,keccak256} from "ethers";
import {generateKeyPairSync,verify} from "node:crypto";
import {feePilotReleaseMessage,verifyFeePilotRelease,executeOneShotFeePilot} from "./protocol-fee-one-shot-pilot.mjs";
import {prepareFeeTransportRequest,verifyFeeTransportResponse,requestReviewedFeeSignature} from "./protocol-fee-live-transport.mjs";
import {canonicalPrivyRequest} from "./standard-privy-auth-transport.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {readFileSync} from "node:fs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const h=x=>"0x"+x.repeat(32);
const terms={chainId:4663,jobId:target.jobId,wallet:target.feeWalletAddress,rewardWei:target.rewardWei,feeWei:target.feeWei,maxGasWei:"10000000000000",maxTotalWei:"20020000000000",proofDigest:h("11"),voucherDigest:h("22"),nonce:0,expiresAt:1120};
test("live release is a distinct signed exact-job proof; changes and expired approvals are denied",async()=>{
 const owner=Wallet.createRandom(),other=Wallet.createRandom();
 const reviewed={proofDigest:terms.proofDigest,voucherDigest:terms.voucherDigest,maximumNetworkFeeWei:"9000000000000",privateEnvelope:{deadline:1180,observation:{nonce:0},ownerGasCapWei:terms.maxGasWei,ownerTotalCapWei:terms.maxTotalWei}};
 const approval={terms,signature:await owner.signMessage(feePilotReleaseMessage(terms))};
 const args={approval,owner:owner.address,now:1000,reviewed};
 assert.equal(verifyFeePilotRelease(args),true);
 for(const change of [{now:1120},{now:800},{owner:other.address},{reviewed:{...reviewed,voucherDigest:h("33")}},{reviewed:{...reviewed,maximumNetworkFeeWei:"10000000000001"}},{approval:{...approval,terms:{...terms,nonce:1}}},{approval:{...approval,terms:{...terms,feeWei:"20000000001"}}},{approval:{...approval,terms:{...terms,maxGasWei:"20000000000000",maxTotalWei:"30020000000000"}}}])assert.throws(()=>verifyFeePilotRelease({...args,...change}));
});
test("candidate disabled before database or network access without exact signed owner release",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};
 const owner=Wallet.createRandom(),url="postgresql://fixture@postgres-f-so.railway.internal/railway";
 const env={VERION_PROTOCOL_FEE_ONE_SHOT_RELEASE:"reviewed-exact-job-v1",VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",VERION_PROTOCOL_FEE_TEST_JOB_ID:target.jobId,VERION_PROTOCOL_FEE_WALLET_ADDRESS:target.feeWalletAddress,ROBINHOOD_DATABASE_URL:url,ROUTER_TEST_OWNER:owner.address};
 const args={pool:{options:{connectionString:url},connect:fail},provider:{getNetwork:fail,broadcastTransaction:fail},fetchImpl:fail,clock:()=>1000000};
 for(const patch of [{},{VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED:"false"},{VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"},{SETTLEMENT_PAUSED:"false"}]){
  const r=await executeOneShotFeePilot({...args,env:{...env,...patch}});
  assert.equal(r.status,"disabled");assert.equal(r.broadcast,false);
 }
 const bad=await executeOneShotFeePilot({...args,env,approval:{terms,signature:"0x"+"11".repeat(65)}});
 assert.equal(bad.status,"one_shot_blocked");assert.equal(bad.broadcast,false);assert.equal(calls,0);
 await assert.rejects(requestReviewedFeeSignature({env,fetchImpl:fail}));assert.equal(calls,0);
});
test("pinned live transport formats exact authenticated request using disposable key only",async()=>{
 const verifier=Wallet.createRandom(),binding={jobId:target.jobId,gasWallet:target.feeWalletAddress,walletId:"qqc98bqwoawn60bpp44dd3v0",policyId:"bh3pwdxt5thtew4k8jjvk697",signerId:"f1ojsx51vsmz3tfzyk7spy5k",appId:"fixture-app"};
 const typed=routerTypedData({routerAddress:d.router,job:{id:target.jobId,payer_agent:target.payerAgent,worker_agent:target.workerAgent,reward_wei:target.rewardWei,result_digest:target.evidenceDigest.slice(2)},epoch:"4",deadline:1200});
 const sig=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
 const tx={type:2,chainId:4663,to:d.routeAddress,value:BigInt(target.feeWei),data:abi.encodeFunctionData("settleWithFee",[typed.message,sig]),nonce:0,gasLimit:200000n,maxFeePerGas:40000000n,maxPriorityFeePerGas:1000000n,accessList:[]};
 const unsigned=Transaction.from(tx).unsignedSerialized,keys=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
 const args={binding,unsigned,envelopeDigest:keccak256(unsigned),authKey:keys.privateKey.export({format:"der",type:"pkcs8"}).toString("base64"),appSecret:"fixture-secret",now:1000000,expiresAt:1120000,maximumNetworkFeeWei:terms.maxGasWei,ownerTotalCapWei:terms.maxTotalWei};
 const req=prepareFeeTransportRequest(args);
 const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>["privy-app-id","privy-request-expiry","privy-idempotency-key"].includes(k)));
 assert.equal(req.url,"https://api.privy.io/v1/wallets/"+binding.walletId+"/rpc");
 assert.equal(req.body.method,"eth_signTransaction");
 assert.equal(req.body.params.transaction.value,"0x4a817c800");
 assert.equal(headers["privy-request-expiry"],"1015000");
 assert.ok(verify("sha256",Buffer.from(canonicalPrivyRequest({version:1,method:"POST",url:req.url,body:req.body,headers})),keys.publicKey,Buffer.from(req.headers["privy-authorization-signature"],"base64")));
 for(const patch of [{maximumNetworkFeeWei:"1"},{ownerTotalCapWei:"1"},{expiresAt:1201000},{binding:{...binding,walletId:"wrong"}},{envelopeDigest:h("aa")}])assert.throws(()=>prepareFeeTransportRequest({...args,...patch}));
 const wrong=await Wallet.createRandom().signTransaction(tx);
 assert.throws(()=>verifyFeeTransportResponse({binding,unsigned,httpStatus:200,response:{method:"eth_signTransaction",data:{signed_transaction:wrong}}}));
});

import {runGenerationWorkerTick} from "./protocol-fee-generation-worker.mjs";
import {generationWorkerGate} from "./protocol-fee-generation-live-scope.mjs";
test("successor worker never accesses RPC, DB or signer when release gates or role are missing",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};
 const url="postgresql://fixture@postgres-f-so.railway.internal/railway";
 const env={VERION_GENERATION_WORKER_ENABLED:"true",VERION_GENERATION_EXECUTION_RELEASE:"generation2-exact-job-v1",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_HANDOFF_ROLE:"payment",RAILWAY_SERVICE_NAME:"nevocops-payment-worker",VERION_PROTOCOL_FEE_TEST_JOB_ID:target.jobId,VERION_PROTOCOL_FEE_WALLET_ADDRESS:target.feeWalletAddress,ROBINHOOD_DATABASE_URL:url,STANDARD_PRIVY_HANDOFF_PRIVATE_KEY:"fixture",VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY:"fixture",VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET:"fixture"};
 const pool={options:{connectionString:url},connect:fail},provider={getNetwork:fail,broadcastTransaction:fail};
 assert.equal(generationWorkerGate({pool,env,role:"payment"}),true);
 for(const patch of [{VERION_GENERATION_WORKER_ENABLED:"false"},{VERION_GENERATION_EXECUTION_RELEASE:"wrong"},{SETTLEMENT_PAUSED:"false"},{ROUTER_VERIFIER_PRIVATE_KEY:"wrong-role"},{VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED:"true"},{VERION_GENERATION_SCHEMA_INSTALL_ENABLED:"true"}]){
  const r=await runGenerationWorkerTick({pool,provider,role:"payment",env:{...env,...patch},fetchImpl:fail});assert.equal(r.status,"generation_worker_disabled");assert.equal(r.broadcast,false);
 }
 assert.equal((await runGenerationWorkerTick({pool,provider,role:"verifier",env,fetchImpl:fail})).status,"generation_worker_disabled");
 assert.equal(calls,0);
});

import {observeGenerationReadiness} from "./protocol-fee-generation-readiness.mjs";
test("readiness cannot access DB, RPC or provider when disabled or execution enabled",async()=>{let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};for(const env of [{},{VERION_GENERATION_READINESS_ENABLED:"true",VERION_GENERATION_WORKER_ENABLED:"true"},{VERION_GENERATION_READINESS_ENABLED:"true",VERION_GENERATION_WORKER_ENABLED:"false",VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED:"true"}]){const r=await observeGenerationReadiness({pool:{connect:fail},provider:{getNetwork:fail},fetchImpl:fail,role:"payment",env});assert.equal(r.status,"generation_readiness_disabled");assert.equal(r.broadcast,false);}assert.equal(calls,0);});

import {assertRuntimeQuorum,runtimeQuorumPublicKey} from "./protocol-fee-runtime-quorum.mjs";
test("Privy response quorum is exactly one matching P-256 authorization key and no other members",()=>{
 const k=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),fp=k.publicKey.export({format:"der",type:"spki"}).toString("base64");
 const q={id:"fixture-quorum",authorization_threshold:1,authorization_keys:[{public_key:fp,display_name:null}],user_ids:null,key_quorum_ids:[]};
 assert.equal(runtimeQuorumPublicKey(q,q.id),fp);assert.doesNotThrow(()=>assertRuntimeQuorum(q,q.id,fp));
 assert.equal(runtimeQuorumPublicKey({...q,authorization_keys:[{public_key:fp.slice(0,60)+"\n"+fp.slice(60)}]},q.id),fp);
 for(const patch of [{id:"other"},{authorization_threshold:2},{authorization_keys:[]},{authorization_keys:[...q.authorization_keys,...q.authorization_keys]},{user_ids:["user"]},{key_quorum_ids:["nested"]},{public_keys:[fp]},{authorization_keys:[{public_key:"AAAA"}]}])assert.throws(()=>assertRuntimeQuorum({...q,...patch},q.id,fp));
 const other=generateKeyPairSync("ec",{namedCurve:"prime256v1"}).publicKey.export({format:"der",type:"spki"}).toString("base64");
 assert.throws(()=>assertRuntimeQuorum(q,q.id,other));
});

import {classifyGenerationIncident,observeGenerationIncident} from "./protocol-fee-generation-incident.mjs";
test("incident classifier never permits retry and distinguishes canonical absence from uncertainty",async()=>{
 const counts={legacyReservation:1,legacyAttempt:0,legacyHash:0,legacyOutcome:0,proposal:1,cutover:1,authorization:1,voucher:1,attempt:0,hash:0,outcome:0,confirmedPayment:0};
 const x={counts,settled:false,confirmedSettled:false,nonce:0,pendingNonce:0,confirmedNonce:0,confirmedTimestamp:1200,deadline:1100};
 assert.equal(classifyGenerationIncident(x),"expired_before_attempt_observed");assert.equal(classifyGenerationIncident({...x,confirmedTimestamp:1000}),"voucher_recorded_no_attempt_observed");assert.equal(classifyGenerationIncident({...x,counts:{...counts,attempt:1}}),"attempt_reconciliation_required");assert.equal(classifyGenerationIncident({...x,pendingNonce:1}),"attempt_reconciliation_required");assert.equal(classifyGenerationIncident({...x,settled:true}),"receipt_reconciliation_required");assert.equal(classifyGenerationIncident({...x,counts:{...counts,hash:1}}),"receipt_reconciliation_required");assert.equal(classifyGenerationIncident({...x,counts:{...counts,voucher:0}}),"journal_review_required");
 let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};const r=await observeGenerationIncident({pool:{connect:fail},provider:{getNetwork:fail,broadcastTransaction:fail},env:{VERION_GENERATION_INCIDENT_ENABLED:"true",VERION_GENERATION_WORKER_ENABLED:"true"}});assert.equal(r.status,"incident_observation_disabled");assert.equal(r.broadcast,false);assert.equal(calls,0);
});

import {classifyIncidentRpcError} from "./protocol-fee-generation-incident.mjs";
test("historical diagnostic classifies provider failures without leaking payloads",()=>{
 assert.equal(classifyIncidentRpcError({info:{error:{code:-32602,message:"historical_state_unavailable"}}}),"historical_state_unavailable");
 assert.equal(classifyIncidentRpcError({code:"CALL_EXCEPTION",reason:"inactive policy"}),"contract_policy_reverted");
 assert.equal(classifyIncidentRpcError({code:"TIMEOUT"}),"rpc_timeout");
 assert.equal(classifyIncidentRpcError({message:"private secret payload"}),"rpc_or_validation_failed");
});

import {validateIncidentArchiveUrl,openIncidentArchiveReader,safeArchiveFailure} from "./protocol-fee-archive-reader.mjs";
test("archive reader uses only explicit reviewed endpoint and matching canonical block, never dispatches",async()=>{
 const url="https://robinhood-mainnet.g.alchemy.com/v2/fixture_key_12345";
 const block={number:100,hash:"0x"+"11".repeat(32),timestamp:1234,baseFeePerGas:100n};
 let closed=0,opened=0;const primary={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>block};
 const makeProvider=()=>{opened++;return {...primary,destroy:()=>closed++};};
 assert.equal(validateIncidentArchiveUrl(url),url);
 for(const bad of ["http://robinhood-mainnet.g.alchemy.com/v2/fixture_key_12345","https://evil.example/v2/fixture_key_12345","https://robinhood-mainnet.g.alchemy.com.evil.example/v2/fixture_key_12345","https://user:pass@robinhood-mainnet.g.alchemy.com/v2/fixture_key_12345",url+"?foo=bar"])assert.throws(()=>validateIncidentArchiveUrl(bad));
 assert.equal((await openIncidentArchiveReader({primary,block,env:{},makeProvider})).source,"primary");assert.equal(opened,0);
 const r=await openIncidentArchiveReader({primary,block,env:{VERION_ARCHIVE_RPC_URL:url},makeProvider});assert.equal(r.source,"archive");assert.equal(opened,1);r.close();assert.equal(closed,1);
 await assert.rejects(()=>openIncidentArchiveReader({primary,block,env:{VERION_ARCHIVE_RPC_URL:url},makeProvider:()=>({...primary,getBlock:async()=>({...block,hash:"0x"+"22".repeat(32)}),destroy:()=>closed++})}));assert.equal(closed,2);
 await assert.rejects(()=>openIncidentArchiveReader({primary,block,env:{VERION_ARCHIVE_RPC_URL:url},makeProvider:()=>({...primary,getNetwork:async()=>({chainId:1n}),destroy:()=>closed++})}));assert.equal(closed,3);
});

test("archive identity failures identify only safe reason codes, never credential or raw errors",async()=>{
 const secret="fixture_key_12345",url="https://robinhood-mainnet.g.alchemy.com/v2/"+secret;
 const block={number:100,hash:"0x"+"11".repeat(32),timestamp:1234,baseFeePerGas:100n};
 const primary={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>block};
 const args={primary,block,env:{VERION_ARCHIVE_RPC_URL:url}};
 const fail=async(patch,reason)=>{
  await assert.rejects(()=>openIncidentArchiveReader({...args,makeProvider:()=>({...primary,...patch,destroy(){}})}),err=>safeArchiveFailure(err)===reason&&!err.message.includes(secret));
 };
 await fail({getNetwork:async()=>{throw Object.assign(Error(secret),{status:401});}},"archive_network_unauthenticated");
 await fail({getNetwork:async()=>{throw Object.assign(Error(secret),{status:403});}},"archive_network_forbidden");
 await fail({getNetwork:async()=>({chainId:46630n})},"archive_chain_mismatch");
 await fail({getBlock:async()=>null},"archive_block_unavailable");
 await fail({getBlock:async()=>({...block,hash:"0x"+"22".repeat(32)})},"archive_block_hash_mismatch");
 await fail({getBlock:async()=>({...block,baseFeePerGas:101n})},"archive_block_base_fee_mismatch");
 assert.equal(safeArchiveFailure(Error(secret)),"archive_network_unavailable");
});

import {verifyFreshFeeEnvelope} from "./protocol-fee-fresh-envelope.mjs";

test("fresh envelope uses a new canonical block after 15 seconds without extending consent or changing the envelope",async()=>{
 const owner=Wallet.createRandom(),verifier=Wallet.createRandom();
 const typed=routerTypedData({routerAddress:d.router,job:{id:target.jobId,payer_agent:target.payerAgent,worker_agent:target.workerAgent,reward_wei:target.rewardWei,result_digest:target.evidenceDigest.slice(2)},epoch:"6",deadline:1300});
 const sig=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 const route=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
 // Use injected fixture code hashes via a matching provider only in the
 // negative path; real archive rehearsal covers actual deployed bytecode.
 const original={number:100,timestamp:1000,hash:h("11"),baseFeePerGas:20000000n},head={number:400,timestamp:1040,hash:h("22"),baseFeePerGas:20288000n};
 const unsigned=Transaction.from({type:2,chainId:4663,to:d.routeAddress,data:route.encodeFunctionData("settleWithFee",[typed.message,sig]),value:BigInt(target.feeWei),nonce:0,gasLimit:370660n,maxFeePerGas:26978800n,maxPriorityFeePerGas:1000000n,accessList:[]}).unsignedSerialized;
 let reads=0;const provider={getBlock:async tag=>{reads++;return tag===100?original:head;},getNetwork:async()=>({chainId:4663n}),getCode:async()=>"0x",getTransactionCount:async()=>0,getBalance:async()=>20000000000000n,send:async()=>"0x"};
 const args={provider,unsigned,observation:{block:100,blockHash:original.hash,now:1000,nonce:0},binding:{gasWallet:owner.address},expectedVoucherDigest:typed.digest,deadline:1300,approvalExpiresAt:1300,clock:()=>1040000};
 await assert.rejects(()=>verifyFreshFeeEnvelope(args),/Fresh fee envelope blocked/);assert.ok(reads>=2,"new block reached state verification rather than failing on original quote age");
 reads=0;await assert.rejects(()=>verifyFreshFeeEnvelope({...args,clock:()=>1300000}));assert.equal(reads,0);
 await assert.rejects(()=>verifyFreshFeeEnvelope({...args,clock:()=>1060000}));
 await assert.rejects(()=>verifyFreshFeeEnvelope({...args,provider:{...provider,getBlock:async()=>({...head,baseFeePerGas:40000000n})}}));
});
