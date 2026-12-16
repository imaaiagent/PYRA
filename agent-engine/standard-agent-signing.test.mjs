import test from "node:test";import assert from "node:assert/strict";
import {Wallet,Transaction,Interface,toBeHex,id,keccak256} from "ethers";
import {ROUTER_ABI,routerTypedData} from "./router-settlement.mjs";
import {standardAgentConsentMessage,standardAgentSigningDigest,assembleStandardAgentSignature,verifyStandardSignedTransaction} from "./standard-agent-signing.mjs";
const addr=n=>"0x"+String(n).repeat(40),abi=new Interface(ROUTER_ABI);
function der(sig){const int=v=>{let b=Buffer.from(toBeHex(BigInt(v)).slice(2),"hex");if(b[0]&128)b=Buffer.concat([Buffer.from([0]),b]);return Buffer.concat([Buffer.from([2,b.length]),b]);};const b=Buffer.concat([int(sig.r),int(sig.s)]);return Buffer.concat([Buffer.from([48,b.length]),b]);}
async function fixture(){
 const owner=Wallet.createRandom(),verifier=Wallet.createRandom(),wallet=Wallet.createRandom();
 const c={chainId:4663,owner:owner.address,vault:addr(1),router:addr(2),routerCodeHash:keccak256("0x6000"),verifier:verifier.address,gasWallet:wallet.address,jobId:"40000000-0000-4000-8000-000000000001",payer:"2",worker:"1",rewardWei:"100",maxGasWei:"1000000",expiresAt:1000};
 const typed=routerTypedData({routerAddress:c.router,job:{id:c.jobId,payer_agent:c.payer,worker_agent:c.worker,reward_wei:c.rewardWei,result_digest:"cd".repeat(32)},epoch:1,deadline:500});
 const verifierSignature=await verifier.signTypedData(typed.domain,typed.types,typed.message),ownerSignature=await owner.signMessage(standardAgentConsentMessage(c));
 const tx={type:2,chainId:4663,to:c.router,nonce:0,value:0n,data:abi.encodeFunctionData("settle",[typed.message,verifierSignature]),gasLimit:50000n,maxFeePerGas:10n,maxPriorityFeePerGas:1n,accessList:[]};
 const observed={chainId:4663,now:100,reviewedCode:true,signerBindingVerified:true,gasWalletCode:"0x",unresolvedOtherPayments:0,jobReserved:true,legacyBroadcastDisabled:true,owner:c.owner,router:c.router,vault:c.vault,vaultOperator:c.router,verifier:c.verifier,gasWallet:c.gasWallet,routerCodeHash:c.routerCodeHash,gasBountyWei:0n,epoch:1,voucherDigest:typed.digest,nonce:0,pendingNonce:0,additionalFeeUpperBoundWei:100n,gasWalletBalanceWei:1000000n};
 return {owner,wallet,tx,args:{unsigned:Transaction.from(tx).unsignedSerialized,consent:c,ownerSignature,typed,verifierSignature,observed}};
}
test("owner-approved voucher only; DER signer produces exact EOA router transaction",async()=>{const f=await fixture(),d=standardAgentSigningDigest(f.args);assert.equal(d.maximumGasWei,500100n);const p=assembleStandardAgentSignature(f.args,der(f.wallet.signingKey.sign(d.digest)));assert.equal(p.raw,await f.wallet.signTransaction(f.tx));assert.equal(p.broadcast,false);});
test("deny changes to job, destination, value, nonce, gas, access list or signer",async()=>{const f=await fixture();for(const change of [{to:addr(3)},{value:1n},{nonce:1},{chainId:1},{data:"0x"},{gasLimit:200000n},{accessList:[{address:addr(1),storageKeys:[]}]}])assert.throws(()=>standardAgentSigningDigest({...f.args,unsigned:Transaction.from({...f.tx,...change}).unsignedSerialized}));for(const change of [{worker:"3"},{rewardWei:"101"},{maxGasWei:"999999"},{gasWallet:Wallet.createRandom().address}])assert.throws(()=>standardAgentSigningDigest({...f.args,consent:{...f.args.consent,...change}}));assert.throws(()=>assembleStandardAgentSignature(f.args,der(Wallet.createRandom().signingKey.sign(Transaction.from(f.tx).unsignedHash))));});
test("fail closed on expired, unsigned, unresolved, unbound, underfunded or reimbursed execution",async()=>{const f=await fixture();for(const change of [{now:1000},{jobReserved:false},{signerBindingVerified:false},{unresolvedOtherPayments:1},{gasBountyWei:1n},{gasWalletCode:"0x6000"},{vaultOperator:f.wallet.address},{pendingNonce:1},{gasWalletBalanceWei:1n},{additionalFeeUpperBoundWei:undefined}])assert.throws(()=>standardAgentSigningDigest({...f.args,observed:{...f.args.observed,...change}}));assert.throws(()=>standardAgentSigningDigest({...f.args,ownerSignature:f.args.verifierSignature}));assert.throws(()=>standardAgentSigningDigest({...f.args,verifierSignature:f.args.ownerSignature}));});

import {buildStandardKmsRequest,verifyStandardKmsResponse} from "./standard-kms-envelope.mjs";
import {crc32c} from "./gcp-signer-provider.mjs";
test("dedicated standard KMS request and response bind exact key and settlement; reject legacy namespace and altered data",async()=>{
 const f=await fixture(),c=f.args.consent,keyRing="projects/verion-test/locations/us-east1/keyRings/gas",requestId=id(["verion-standard-gas-v1","4663",c.vault.toLowerCase(),c.payer,c.owner.toLowerCase()].join(":")),keyRef="verion-"+Buffer.from(requestId.slice(2),"hex").toString("base64url"),name=keyRing+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1";
 const binding={state:"provisioned",chainId:4663,agentId:c.payer,owner:c.owner,vault:c.vault,router:c.router,routerCodeHash:c.routerCodeHash,gasWallet:c.gasWallet,keyRing,requestId,keyRef,keyVersionResource:name};
 const args={binding,signing:f.args,pinnedKeyRing:keyRing},r=buildStandardKmsRequest(args),digest=Buffer.from(Transaction.from(f.args.unsigned).unsignedHash.slice(2),"hex");
 assert.equal(r.name,name);assert.equal(r.body.digest.sha256,digest.toString("base64"));assert.equal(r.body.digestCrc32c,String(crc32c(digest)));
 const mock=w=>{const bytes=der(w.signingKey.sign(Transaction.from(f.args.unsigned).unsignedHash));return {name,protectionLevel:"HSM",verifiedDigestCrc32c:true,signature:bytes.toString("base64"),signatureCrc32c:String(crc32c(bytes))};};
 assert.equal(verifyStandardKmsResponse({...args,response:mock(f.wallet)}).raw,await f.wallet.signTransaction(f.tx));
 for(const change of [{agentId:"3"},{gasWallet:Wallet.createRandom().address},{routerCodeHash:"0x"+"12".repeat(32)},{keyVersionResource:name+"/2"},{requestId:id(["verion-signer-v1","4663",c.vault.toLowerCase(),c.payer,c.owner.toLowerCase()].join(":"))}])assert.throws(()=>buildStandardKmsRequest({...args,binding:{...binding,...change}}));
 for(const change of [{signatureCrc32c:"0"},{verifiedDigestCrc32c:false},{protectionLevel:"SOFTWARE"},{name:name+"/2"}])assert.throws(()=>verifyStandardKmsResponse({...args,response:{...mock(f.wallet),...change}}));
 assert.throws(()=>verifyStandardKmsResponse({...args,response:mock(Wallet.createRandom())}));
 assert.throws(()=>buildStandardKmsRequest({...args,signing:{...f.args,unsigned:Transaction.from({...f.tx,value:1n}).unsignedSerialized}}));
});

import {requestStandardKmsSignature} from "./standard-kms-transport.mjs";
test("KMS transport disabled by default; scoped mock request verifies response and never retries or broadcasts",async()=>{
 const f=await fixture(),c=f.args.consent,keyRing="projects/verion-test/locations/us-east1/keyRings/gas",requestId=id(["verion-standard-gas-v1","4663",c.vault.toLowerCase(),c.payer,c.owner.toLowerCase()].join(":")),keyRef="verion-"+Buffer.from(requestId.slice(2),"hex").toString("base64url"),name=keyRing+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1";
 const binding={state:"provisioned",chainId:4663,agentId:c.payer,owner:c.owner,vault:c.vault,router:c.router,routerCodeHash:c.routerCodeHash,gasWallet:c.gasWallet,keyRing,requestId,keyRef,keyVersionResource:name};
 const env={STANDARD_KMS_SIGNING_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",SETTLEMENT_PAUSED:"true",STANDARD_KMS_TEST_JOB_ID:c.jobId,STANDARD_KMS_TEST_AGENT_ID:c.payer,STANDARD_GAS_KEY_RING:keyRing,EXTERNAL_AGENT_PILOT_OWNERS:c.owner};
 let calls=0,tokens=0;
 const args={binding,signing:f.args,pinnedKeyRing:keyRing,env,getAccessToken:async()=>{tokens++;return "mock-token";},fetchImpl:async(url,opts)=>{calls++;assert.equal(url,"https://cloudkms.googleapis.com/v1/"+name+":asymmetricSign");assert.equal(opts.redirect,"error");const body=JSON.parse(opts.body),d=Buffer.from(body.digest.sha256,"base64"),bytes=der(f.wallet.signingKey.sign("0x"+d.toString("hex")));return {ok:true,json:async()=>({name,protectionLevel:"HSM",verifiedDigestCrc32c:true,signature:bytes.toString("base64"),signatureCrc32c:String(crc32c(bytes))})};}};
 for(const change of [{STANDARD_KMS_SIGNING_PILOT_ENABLED:"false"},{STANDARD_KMS_TEST_AGENT_ID:"3"},{ROUTER_RUNTIME_ENABLED:"true"},{STANDARD_AGENT_EXECUTION_ENABLED:"true"}])await assert.rejects(requestStandardKmsSignature({...args,env:{...env,...change}}));
 await assert.rejects(requestStandardKmsSignature({...args,signing:{...f.args,unsigned:Transaction.from({...f.tx,value:1n}).unsignedSerialized}}));assert.equal(tokens,0);assert.equal(calls,0);
 const p=await requestStandardKmsSignature(args);assert.equal(p.raw,await f.wallet.signTransaction(f.tx));assert.equal(p.broadcast,false);assert.equal(calls,1);
 let failed=0;await assert.rejects(requestStandardKmsSignature({...args,fetchImpl:async()=>{failed++;throw Error("credential should not leak");}}),{message:"Standard KMS signer unavailable or disabled"});assert.equal(failed,1);
});

test("provider-neutral sign-only response must preserve every reviewed transaction field and dedicated wallet",async()=>{
 const f=await fixture(),raw=await f.wallet.signTransaction(f.tx);
 const checked=verifyStandardSignedTransaction(f.args,raw);
 assert.equal(checked.raw,raw);assert.equal(checked.hash,Transaction.from(raw).hash);assert.equal(checked.maximumGasWei,500100n);assert.equal(checked.signer,f.wallet.address.toLowerCase());assert.equal(checked.paymentAuthorized,false);assert.equal(checked.broadcast,false);
 for(const change of [{chainId:1},{to:addr(3)},{value:1n},{nonce:1},{gasLimit:50001n},{maxFeePerGas:11n},{maxPriorityFeePerGas:2n},{data:"0x"},{accessList:[{address:addr(1),storageKeys:[]}]}]){
  const altered=await f.wallet.signTransaction({...f.tx,...change});assert.throws(()=>verifyStandardSignedTransaction(f.args,altered));
 }
 const wrong=await Wallet.createRandom().signTransaction(f.tx);
 for(const bad of [wrong,f.args.unsigned,"0x",raw+"00",raw.toUpperCase()])assert.throws(()=>verifyStandardSignedTransaction(f.args,bad));
 for(const change of [{now:1000},{jobReserved:false},{signerBindingVerified:false},{gasWalletBalanceWei:1n},{pendingNonce:1},{additionalFeeUpperBoundWei:undefined}])assert.throws(()=>verifyStandardSignedTransaction({...f.args,observed:{...f.args.observed,...change}},raw));
});

import {standardPrivyExternalId,prepareStandardPrivySignOnly,requestStandardPrivySignOnly} from "./standard-privy-sign-only.mjs";
test("Privy sign-only adapter is exact-job scoped and verifies returned transaction bytes",async()=>{
 const f=await fixture(),c=f.args.consent,externalId=standardPrivyExternalId({owner:c.owner,vault:c.vault,agentId:c.payer});
 const binding={provider:"privy",state:"provisioned",chainId:4663,agentId:c.payer,owner:c.owner,vault:c.vault,router:c.router,routerCodeHash:c.routerCodeHash,gasWallet:c.gasWallet,externalId,appId:"app-fixture",walletId:"wallet-fixture",policyId:"policy-fixture"};
 const env={STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED:"true",SETTLEMENT_PAUSED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",STANDARD_PRIVY_TEST_JOB_ID:c.jobId,STANDARD_PRIVY_TEST_AGENT_ID:c.payer,STANDARD_PRIVY_APP_ID:binding.appId,STANDARD_PRIVY_TEST_WALLET_ID:binding.walletId,STANDARD_PRIVY_TEST_POLICY_ID:binding.policyId,EXTERNAL_AGENT_PILOT_OWNERS:c.owner};
 let calls=0;
 const args={binding,signing:f.args,env,signOnly:async req=>{calls++;assert.equal(req.method,"eth_signTransaction");assert.equal(req.walletId,binding.walletId);assert.equal(req.params.transaction.chain_id,4663);assert.equal(req.params.transaction.type,2);assert.equal(req.params.transaction.value,"0x0");assert.equal(req.params.transaction.data,f.tx.data);assert.equal(req.params.transaction.gas_limit,"0xc350");return {method:"eth_signTransaction",data:{signed_transaction:await f.wallet.signTransaction(f.tx)}};}};
 for(const change of [{STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED:"false"},{STANDARD_PRIVY_TEST_JOB_ID:"other"},{STANDARD_AGENT_EXECUTION_ENABLED:"true"},{STANDARD_KMS_SIGNING_PILOT_ENABLED:"true"},{ROUTER_RUNTIME_ENABLED:"true"}])await assert.rejects(requestStandardPrivySignOnly({...args,env:{...env,...change}}));
 for(const change of [{walletId:"wrong"},{policyId:"wrong"},{externalId:"wrong"},{gasWallet:addr(9)},{appId:"wrong"}])await assert.rejects(requestStandardPrivySignOnly({...args,binding:{...binding,...change}}));
 await assert.rejects(requestStandardPrivySignOnly({...args,signing:{...f.args,unsigned:Transaction.from({...f.tx,value:1n}).unsignedSerialized}}));
 assert.equal(calls,0);assert.equal(prepareStandardPrivySignOnly(args).broadcast,false);
 const good=await requestStandardPrivySignOnly(args);assert.equal(good.raw,await f.wallet.signTransaction(f.tx));assert.equal(good.broadcast,false);assert.equal(calls,1);
 await assert.rejects(requestStandardPrivySignOnly({...args,signOnly:async()=>({method:"eth_sendTransaction",data:{hash:"0x123"}})}));
 await assert.rejects(requestStandardPrivySignOnly({...args,signOnly:async()=>({method:"eth_signTransaction",data:{signed_transaction:await f.wallet.signTransaction({...f.tx,value:1n})}})}));
});

import {generateKeyPairSync,verify as verifyRequestSignature} from "node:crypto";
import {requestAuthenticatedPrivySignature} from "./standard-privy-auth-transport.mjs";
test("authenticated Privy transport signs only exact reviewed request with P256 and verifies response",async()=>{
 const f=await fixture(),c=f.args.consent,externalId=standardPrivyExternalId({owner:c.owner,vault:c.vault,agentId:c.payer});
 const binding={provider:"privy",state:"provisioned",chainId:4663,agentId:c.payer,owner:c.owner,vault:c.vault,router:c.router,routerCodeHash:c.routerCodeHash,gasWallet:c.gasWallet,externalId,appId:"app-fixture",walletId:"wallet-fixture",policyId:"policy-fixture"};
 const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
 const env={STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true",STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"full_access",SETTLEMENT_PAUSED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",STANDARD_PRIVY_TEST_JOB_ID:c.jobId,STANDARD_PRIVY_TEST_AGENT_ID:c.payer,STANDARD_PRIVY_APP_ID:binding.appId,STANDARD_PRIVY_TEST_WALLET_ID:binding.walletId,STANDARD_PRIVY_TEST_POLICY_ID:binding.policyId,EXTERNAL_AGENT_PILOT_OWNERS:c.owner,STANDARD_PRIVY_RUNTIME_APP_SECRET:"fixture-secret",STANDARD_PRIVY_RUNTIME_AUTH_KEY:"wallet-auth:"+privateKey.export({type:"pkcs8",format:"der"}).toString("base64")};
 let calls=0;
 const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const args={binding,signing:f.args,env,clock:()=>100000,fetchImpl:async(url,opts)=>{
 calls++;assert.equal(url,"https://api.privy.io/v1/wallets/wallet-fixture/rpc");assert.equal(opts.method,"POST");assert.equal(opts.redirect,"error");
 const body=JSON.parse(opts.body),headers=Object.fromEntries(Object.entries(opts.headers).filter(([k])=>["privy-app-id","privy-request-expiry","privy-idempotency-key"].includes(k)));
 assert.equal(body.method,"eth_signTransaction");assert.equal(headers["privy-request-expiry"],"115000");
 assert.ok(verifyRequestSignature("sha256",Buffer.from(canonical({version:1,method:"POST",url,body,headers})),publicKey,Buffer.from(opts.headers["privy-authorization-signature"],"base64")));
 return {ok:true,text:async()=>JSON.stringify({method:"eth_signTransaction",data:{signed_transaction:await f.wallet.signTransaction(f.tx)}})};
 }};
 for(const change of [{STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"false"},{STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only"},{STANDARD_PRIVY_RUNTIME_AUTH_KEY:"wrong"},{STANDARD_PRIVY_TEST_WALLET_ID:"wrong"},{STANDARD_PRIVY_TEST_JOB_ID:"wrong"}])await assert.rejects(requestAuthenticatedPrivySignature({...args,env:{...env,...change}}));
 await assert.rejects(requestAuthenticatedPrivySignature({...args,binding:{...binding,state:"review_saved"}}));
 assert.equal(calls,0);
 const r=await requestAuthenticatedPrivySignature(args);assert.equal(r.broadcast,false);assert.equal(r.paymentAuthorized,false);assert.equal(r.raw,await f.wallet.signTransaction(f.tx));assert.equal(calls,1);
 await assert.rejects(requestAuthenticatedPrivySignature({...args,fetchImpl:async()=>({ok:false,status:403})}),{message:"Privy authenticated sign-only transport unavailable"});
});

import {privyProductionConsentMessage,privyJobConsentMessage} from "./standard-settlement-identity.mjs";
import {reviewRecordedPrivyConsent,reviewPrivySigningEnvelope,reviewPrivySignedFixture,rehearsePrivyProductionRequest,quoteReviewedPrivySettlement} from "./standard-privy-production-signing.mjs";
test("production journal and exact voucher bind isolated Privy signing review without live signing or broadcast",async()=>{
 const f=await fixture(),c=f.args.consent,epoch="1",evidenceDigest=f.args.typed.message.evidenceDigest;
 const binding={provider:"privy",state:"identity_reviewed",agentId:c.payer,owner:c.owner,vault:c.vault,router:c.router,gasWallet:c.gasWallet,routerCodeHash:c.routerCodeHash,appId:"app",walletId:"wallet",policyId:"policy",policyDigest:id("policy"),walletDigest:id("wallet"),signerId:"runtime",policyOwnerId:"admin"};
 binding.internalReference=standardPrivyExternalId(binding);
 const proof={binding,consent:c,epoch,evidenceDigest},message=privyProductionConsentMessage(proof),signature=await f.owner.signMessage(message);
 const journal={job_id:c.jobId,payer_agent:c.payer,epoch,evidence_digest:evidenceDigest,consent:c,signature,proof_digest:id(message),policy_digest:binding.policyDigest,wallet_digest:binding.walletDigest,reviewed_block:"90",reviewed_block_hash:id("previous"),reviewed_at:"90",expires_at:String(c.expiresAt)};
 const head={number:100,hash:id("block"),timestamp:100},candidate={jobId:c.jobId,owner:c.owner,verifier:c.verifier,head,typed:f.args.typed};
 const observation={now:100,chainId:4663,block:100,blockHash:head.hash,canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,routerCodeHash:c.routerCodeHash,epoch,policyExpiresAt:600,recipientAllowed:true,legacyGasDisabled:true,owner:c.owner,vaultOperator:c.router,gasWallet:c.gasWallet,verifier:c.verifier,remainingRewardWei:"100",gasWalletBalanceWei:"1000000",estimatedGasWei:null,journalBlockCanonical:true,journalBlockHash:journal.reviewed_block_hash,isolatedFixture:true,gasWalletCode:"0x",nonce:0,pendingNonce:0};
 const args={binding,journal,candidate,observation,unsigned:f.args.unsigned,verifierSignature:f.args.verifierSignature,fee:{model:"isolated_fixture",additionalFeeUpperBoundWei:100n},env:{STANDARD_AGENT_LOCAL_TEST:"true",STANDARD_PRIVY_SIGNING_REHEARSAL_ENABLED:"true",SETTLEMENT_PAUSED:"true"}};
 assert.equal(reviewRecordedPrivyConsent(args).status,"production_consent_reviewed");
 const feeInterface=new Interface(["function gasEstimateComponents(address,bool,bytes) returns(uint64,uint64,uint256,uint256)"]);
 const quoteEnv={STANDARD_PRIVY_EXACT_FEE_QUOTE_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only"};
 const quoteProvider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>head,getCode:async address=>address.toLowerCase()===c.gasWallet.toLowerCase()?"0x":"0x6000",getBalance:async()=>1000000n,getTransactionCount:async()=>0,getFeeData:async()=>({maxFeePerGas:10n,maxPriorityFeePerGas:1n}),send:async(method,[tx,tag])=>{
  assert.equal(tag,"0x64");assert.equal(tx.from,c.gasWallet.toLowerCase());
  if(method==="eth_estimateGas"){assert.equal(tx.to,c.router.toLowerCase());assert.equal(tx.data,f.tx.data);return "0xc350";}
  assert.equal(method,"eth_call");const [to,creation,data]=feeInterface.decodeFunctionData("gasEstimateComponents",tx.data);assert.equal(to.toLowerCase(),c.router.toLowerCase());assert.equal(creation,false);assert.equal(data,f.tx.data);
  return feeInterface.encodeFunctionResult("gasEstimateComponents",[50000n,10000n,5n,20n]);
 }};
 const quoteArgs={binding,journal,candidate,observation,verifierSignature:f.args.verifierSignature,provider:quoteProvider,env:quoteEnv};
 const quote=await quoteReviewedPrivySettlement(quoteArgs);
 assert.equal(quote.status,"exact_settlement_fee_quoted");assert.equal(quote.parentGasUnits,"10000");assert.equal(quote.executionGasUnits,"40000");assert.equal(quote.estimatedFeeWei,"250000");assert.equal(quote.suggestedGasLimit,"60000");assert.equal(quote.suggestedFeeEnvelopeWei,"600000");assert.equal(quote.withinOwnerCap,true);assert.equal(quote.walletCoversSuggestedEnvelope,true);
 for(const key of ["paymentAuthorized","broadcast","executionReady","mainnetFeeBoundVerified"])assert.equal(quote[key],false);
 const high=await quoteReviewedPrivySettlement({...quoteArgs,provider:{...quoteProvider,getFeeData:async()=>({maxFeePerGas:100n,maxPriorityFeePerGas:1n})}});
 assert.equal(high.withinOwnerCap,false);assert.equal(high.walletCoversSuggestedEnvelope,false);
 for(const change of [{STANDARD_PRIVY_EXACT_FEE_QUOTE_ENABLED:"false"},{STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true"},{PAYMENT_EXECUTION_ENABLED:"true"},{STANDARD_PRIVY_CREDENTIAL_SCOPE:"full_access"}])await assert.rejects(quoteReviewedPrivySettlement({...quoteArgs,env:{...quoteEnv,...change}}));
 for(const change of [{getNetwork:async()=>({chainId:1n})},{getBlock:async()=>({...head,hash:id("changed")})},{getCode:async()=>"0x6001"},{getTransactionCount:async(_,tag)=>tag==="pending"?1:0},{getBalance:async()=>1n},{send:async()=>{throw Error("RPC unavailable");}}])await assert.rejects(quoteReviewedPrivySettlement({...quoteArgs,provider:{...quoteProvider,...change}}));
 await assert.rejects(quoteReviewedPrivySettlement({...quoteArgs,verifierSignature:f.args.ownerSignature}));

 assert.equal(reviewPrivySigningEnvelope(args).maximumGasWei,"500100");
 const raw=await f.wallet.signTransaction(f.tx),result=reviewPrivySignedFixture(args,raw);
 assert.equal(result.signatureVerified,true);
 for(const k of ["broadcast","paymentAuthorized","executionReady","mainnetFeeBoundVerified"])assert.equal(result[k],false);
 assert.equal(result.raw,undefined);
 const requestFixture={...args,env:{...args.env,STANDARD_PRIVY_REQUEST_FIXTURE_ENABLED:"true"}};
 const roundtrip=await rehearsePrivyProductionRequest({signing:requestFixture,fixtureSigner:f.wallet});
 assert.equal(roundtrip.status,"isolated_privy_request_roundtrip_verified");assert.equal(roundtrip.requestMethod,"eth_signTransaction");assert.equal(roundtrip.signatureVerified,true);assert.equal(roundtrip.maximumGasWei,"500100");
 for(const key of ["raw","digest","request","signed_transaction"])assert.equal(roundtrip[key],undefined);
 for(const key of ["paymentAuthorized","broadcast","executionReady","mainnetFeeBoundVerified"])assert.equal(roundtrip[key],false);
 let calls=0;const signer={getAddress:()=>f.wallet.getAddress(),signTransaction:async tx=>{calls++;return f.wallet.signTransaction({...tx,nonce:1});}};
 await assert.rejects(rehearsePrivyProductionRequest({signing:args,fixtureSigner:signer}));
 await assert.rejects(rehearsePrivyProductionRequest({signing:{...requestFixture,env:{...requestFixture.env,STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true"}},fixtureSigner:signer}));
 assert.equal(calls,0);
 await assert.rejects(rehearsePrivyProductionRequest({signing:requestFixture,fixtureSigner:signer}));assert.equal(calls,1);
 await assert.rejects(rehearsePrivyProductionRequest({signing:requestFixture,fixtureSigner:Wallet.createRandom()}));
 const rehearsal=await f.owner.signMessage(privyJobConsentMessage(proof));
 for(const change of [{signature:rehearsal},{proof_digest:id("forged")},{epoch:"2"},{evidence_digest:id("different")},{wallet_digest:id("different")},{reviewed_at:"101"},{job_id:"different"}])assert.throws(()=>reviewPrivySigningEnvelope({...args,journal:{...journal,...change}}));
 for(const change of [{journalBlockCanonical:false},{journalBlockHash:id("reorg")},{pendingNonce:1},{gasWalletCode:"0x6000"},{gasWalletBalanceWei:"1"}])assert.throws(()=>reviewPrivySigningEnvelope({...args,observation:{...observation,...change}}));
 for(const change of [{value:1n},{to:addr(3)},{nonce:1},{gasLimit:200000n},{data:"0x"},{chainId:1}])assert.throws(()=>reviewPrivySigningEnvelope({...args,unsigned:Transaction.from({...f.tx,...change}).unsignedSerialized}));
 for(const change of [{STANDARD_AGENT_LOCAL_TEST:"false"},{STANDARD_PRIVY_SIGNING_REHEARSAL_ENABLED:"false"},{PAYMENT_EXECUTION_ENABLED:"true"},{STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true"}])assert.throws(()=>reviewPrivySigningEnvelope({...args,env:{...args.env,...change}}));
 assert.throws(()=>reviewPrivySigningEnvelope({...args,fee:{model:"mainnet_estimate",additionalFeeUpperBoundWei:0n}}));
 assert.throws(()=>reviewPrivySigningEnvelope({...args,verifierSignature:f.args.ownerSignature}));
 const wrongWallet=await Wallet.createRandom().signTransaction(f.tx),altered=await f.wallet.signTransaction({...f.tx,value:1n});
 for(const bad of [wrongWallet,altered,args.unsigned])assert.throws(()=>reviewPrivySignedFixture(args,bad));
 const signed=Transaction.from(raw),txHash=signed.hash,receiptHash=id("receipt block"),latestHash=id("latest block");
 const attempt={jobId:c.jobId,proofDigest:journal.proof_digest,preparedAt:100,deadline:500,voucherDigest:candidate.typed.digest,verifierSignature:f.args.verifierSignature,unsigned:args.unsigned,txHash};
 const actual={...f.tx,hash:txHash,blockHash:receiptHash,blockNumber:101,from:c.gasWallet,chainId:4663n};
 const paymentAbi=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
 const log=(a,iface,name,values)=>({address:a,...iface.encodeEventLog(iface.getEvent(name),values)});
 const m=candidate.typed.message,logs=[log(c.router,abi,"JobSettled",[m.jobId,BigInt(m.payer),BigInt(m.worker),BigInt(m.reward),m.evidenceDigest,BigInt(m.epoch),candidate.typed.digest]),log(c.vault,paymentAbi,"NevoPayment",[BigInt(m.payer),BigInt(m.worker),BigInt(m.reward)])];
 let status=1,visible=true,latest=130,wrongFrom=false;
 const receipt=()=>({hash:txHash,blockHash:receiptHash,blockNumber:101,from:c.gasWallet,to:c.router,status,logs:status===1?logs:[],confirmations:async()=>latest-100});
 const receiptProvider={getNetwork:async()=>({chainId:4663n}),getTransaction:async()=>visible?{...actual,from:wrongFrom?c.owner:c.gasWallet}:null,getTransactionReceipt:async()=>visible?receipt():null,
 getBlock:async n=>n===90?{number:90,hash:journal.reviewed_block_hash,timestamp:90}:n===101?{number:101,hash:receiptHash,timestamp:101}:{number:latest,hash:latestHash,timestamp:latest},
 getCode:async()=>"0x6000",
 send:async method=>method==="eth_getTransactionByHash"?{hash:txHash,blockHash:receiptHash,blockNumber:"0x65",type:"0x2",chainId:"0x1237",gas:"0xc350",maxFeePerGas:"0xa",maxPriorityFeePerGas:"0x1"}:{transactionHash:txHash,blockHash:receiptHash,blockNumber:"0x65",type:"0x2",gasUsed:"0x9c40",effectiveGasPrice:"0x5",gasUsedForL1:"0x2710",status:"0x"+status}};
 const receiptArgs={provider:receiptProvider,binding,journal,attempt,env:{STANDARD_PRIVY_RECEIPT_REVIEW_ENABLED:"true",SETTLEMENT_PAUSED:"true"}};
 const confirmed=await inspectPrivySettlementReceipt(receiptArgs);assert.equal(confirmed.status,"settlement_receipt_observed");assert.equal(confirmed.paymentConfirmed,true);assert.equal(confirmed.actualFeeWei,"200000");
 for(const key of ["paymentAuthorized","broadcast","executionReady","accountingUpdated","retryAllowed","mainnetFeeBoundVerified"])assert.equal(confirmed[key],false);
 visible=false;assert.equal((await inspectPrivySettlementReceipt(receiptArgs)).status,"receipt_unresolved");visible=true;
 latest=110;assert.equal((await inspectPrivySettlementReceipt(receiptArgs)).status,"receipt_unconfirmed");latest=130;
 status=0;const failed=await inspectPrivySettlementReceipt(receiptArgs);assert.equal(failed.status,"reverted_receipt_observed");assert.equal(failed.paymentConfirmed,false);assert.equal(failed.retryAllowed,false);status=1;
 wrongFrom=true;await assert.rejects(inspectPrivySettlementReceipt(receiptArgs));wrongFrom=false;
 await assert.rejects(inspectPrivySettlementReceipt({...receiptArgs,attempt:{...attempt,proofDigest:id("wrong")}}));
 await assert.rejects(inspectPrivySettlementReceipt({...receiptArgs,env:{...receiptArgs.env,PAYMENT_EXECUTION_ENABLED:"true"}}));
 await assert.rejects(inspectPrivySettlementReceipt({...receiptArgs,provider:{...receiptProvider,getCode:async()=>"0x6001"}}));

});

import {inspectPrivySettlementReceipt} from "./standard-privy-receipt-review.mjs";
