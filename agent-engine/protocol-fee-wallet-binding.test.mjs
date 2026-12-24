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

import {agentWalletSetupMessage,verifyAgentWalletSetup,planAgentJobPolicy,reviewAgentJobWallet} from "./agent-wallet-onboarding-review.mjs";
test("agent wallet setup review is reusable across distinct jobs but each exact policy must be independently matched",async()=>{
 const f=fixture(),now=1000,expiresAt=4600,identity=f.binding,legacy=f.legacy;
 const signature=await f.owner.signMessage(agentWalletSetupMessage({identity,legacy,expiresAt}));
 const setupInput={identity,legacy,sessionOwner:f.owner.address,expiresAt,signature};
 const setup=verifyAgentWalletSetup({...setupInput,now});
 assert.equal(setup.status,"agent_wallet_setup_reviewed_only");assert.equal(setup.walletCreated,false);assert.equal(setup.paymentAuthorized,false);
 const job={id:identity.jobId,payer_agent:identity.agentId,worker_agent:"1",reward_wei:identity.rewardWei,status:"pending",approval_signature:null};
 const other={...job,id:"81000000-0000-4000-8000-000000000100",worker_agent:"3",reward_wei:"20000000000000"};
 const plan=planAgentJobPolicy({setup,job,now}),plan2=planAgentJobPolicy({setup,job:other,now});
 assert.equal(plan.feeWei,"20000000000");assert.equal(plan2.feeWei,"40000000000");assert.equal(plan.policy.rules[0].conditions[2].value,plan.feeWei);assert.equal(plan2.policy.rules[0].conditions[2].value,plan2.feeWei);
 const reviewed=reviewAgentJobWallet({setupInput,job,policy:f.policy,wallet:f.wallet,now});
 assert.equal(reviewed.binding.jobId,job.id);assert.equal(reviewed.binding.gasWallet,identity.gasWallet.toLowerCase());assert.equal(reviewed.providerEnforcementVerified,false);
 assert.throws(()=>reviewAgentJobWallet({setupInput,job:other,policy:f.policy,wallet:f.wallet,now}));
 const policy2={...f.policy,id:"new-exact-policy",rules:plan2.policy.rules},wallet2={...f.wallet,policy_ids:[policy2.id],additional_signers:[{signer_id:identity.signerId,override_policy_ids:[policy2.id]}]};
 const next=reviewAgentJobWallet({setupInput,job:other,policy:policy2,wallet:wallet2,now});
 assert.equal(next.binding.jobId,other.id);assert.equal(next.binding.walletId,reviewed.binding.walletId);
 for(const o of [setup,plan,plan2,reviewed,next])for(const k of ["paymentAuthorized","broadcast","walletCreated","policyChanged","fundingAuthorized","retryAllowed"])assert.equal(o[k],false);
 // The setup signature is not a per-job fee identity signature.
 assert.throws(()=>verifyFeeWalletReview({binding:reviewed.binding,legacy,expiresAt:1240,now,signature}));
 for(const patch of [{agentId:"99"},{owner:Wallet.createRandom().address},{walletId:legacy.walletId},{signerId:legacy.signerId},{gasWallet:legacy.gasWallet},{policyOwnerId:identity.signerId}])assert.throws(()=>verifyAgentWalletSetup({...setupInput,identity:{...identity,...patch},now}));
 for(const patch of [{payer_agent:"99"},{worker_agent:identity.agentId},{status:"completed"},{approval_signature:"existing"},{reward_wei:"0"}])assert.throws(()=>planAgentJobPolicy({setup,job:{...job,...patch},now}));
 assert.throws(()=>verifyAgentWalletSetup({...setupInput,now:expiresAt}));
 assert.throws(()=>reviewAgentJobWallet({setupInput,job,policy:f.policy,wallet:{...f.wallet,policy_ids:[f.policy.id,"extra"]},now}));
 assert.throws(()=>reviewAgentJobWallet({setupInput,job,policy:f.policy,wallet:{...f.wallet,exported_at:"2026-12-19"},now}));
});

import {provisioningFixtureMessage,startProvisioningFixture,advanceProvisioningFixture,provisioningFixtureIntent,projectProvisioningFixture} from "./agent-wallet-provisioning.fixture.mjs";
test("wallet provisioning rehearsal binds owner and agent; deny-all policy precedes unfunded wallet",async()=>{
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),now=1000;
 const request={requestId:"81000000-0000-4000-8000-000000000099",agentId:"2",owner:owner.address,appId:"fixture-app",adminId:"fixture-admin",expiresAt:1600};
 const signature=await owner.signMessage(provisioningFixtureMessage(request));
 const args={request,signature,sessionOwner:owner.address,canonicalOwner:owner.address,now};
 const start=startProvisioningFixture(args);
 assert.equal(start.phase,"requested");assert.equal(provisioningFixtureIntent(start),null);
 for(const patch of [{sessionOwner:gas.address},{canonicalOwner:gas.address},{request:{...request,agentId:"3"}},{now:1600}])assert.throws(()=>startProvisioningFixture({...args,...patch}));
 const step=(s,action,observation,at=s.at+1)=>advanceProvisioningFixture(s,{action,observation,expectedRevision:s.revision,now:at});
 assert.throws(()=>step(start,"claim_wallet"));
 const p=step(start,"claim_policy"),intent=provisioningFixtureIntent(p);
 assert.equal(intent.operation,"create_deny_all_policy");assert.equal(intent.providerMutation,false);
 const po={fixture:true,idempotencyKey:intent.idempotencyKey,appId:request.appId,adminId:request.adminId,policyId:"fixture-policy",denyAll:true,allowRules:0};
 for(const patch of [{allowRules:1},{denyAll:false},{fixture:false},{idempotencyKey:"wrong"},{adminId:"other"}])assert.throws(()=>step(p,"observe_policy",{...po,...patch}));
 const policy=step(p,"observe_policy",po);
 const w=step(policy,"claim_wallet"),wi=provisioningFixtureIntent(w);
 assert.equal(wi.operation,"create_unfunded_wallet");assert.equal(wi.policyId,po.policyId);
 const wo={fixture:true,idempotencyKey:wi.idempotencyKey,appId:request.appId,adminId:request.adminId,walletId:"fixture-wallet",walletAddress:gas.address,policyId:po.policyId,chainId:4663,balanceWei:"0",runtimeSignerCount:0,exported:false,imported:false};
 for(const patch of [{balanceWei:"1"},{runtimeSignerCount:1},{exported:true},{imported:true},{chainId:1},{policyId:"other"},{walletAddress:owner.address}])assert.throws(()=>step(w,"observe_wallet",{...wo,...patch}));
 const observed=step(w,"observe_wallet",wo),done=step(observed,"finish_review");
 assert.equal(done.phase,"review_ready");assert.equal(done.revision,6);
 assert.throws(()=>step(done,"claim_wallet"));
 assert.throws(()=>advanceProvisioningFixture(p,{action:"observe_policy",observation:po,expectedRevision:1,now:1002}));
 for(const s of [start,p,policy,w,observed,done]){
  const view=projectProvisioningFixture(s);
  for(const k of ["paymentAuthorized","broadcast","retryAllowed","providerMutation","walletCreated","policyChanged","fundingAuthorized"])assert.equal(view[k],false);
  assert.equal(Object.hasOwn(view,"request"),false);
 }
 const uncertain=step(w,"uncertain",undefined,1700);
 assert.equal(uncertain.phase,"uncertain");assert.equal(provisioningFixtureIntent(uncertain),null);
 assert.throws(()=>step(uncertain,"claim_wallet"));assert.throws(()=>step(uncertain,"observe_wallet",wo));
 assert.throws(()=>step(p,"observe_policy",po,1600));
});

import {bootstrapExternalId,buildBootstrapRequests,verifyBootstrapSnapshots,reconcilePrivyBootstrap} from "./privy-bootstrap-adapter.mjs";
test("Privy bootstrap request contracts deny all and bind stable external IDs to distinct agents",()=>{
 const f=fixture(),identity={appId:"fixture-app",agentId:"2",owner:f.owner.address,adminId:"fixture-admin"};
 const plan=buildBootstrapRequests({...identity,policyId:"bootstrap-policy"});
 assert.match(plan.externalId,/^[a-f0-9]{64}$/);
 assert.equal(bootstrapExternalId({...identity,owner:Wallet.createRandom().address}),plan.externalId);
 assert.notEqual(bootstrapExternalId({...identity,agentId:"3"}),plan.externalId);
 assert.notEqual(bootstrapExternalId({...identity,appId:"another-app"}),plan.externalId);
 assert.deepEqual(plan.policy.body.rules,[]);
 assert.deepEqual(plan.wallet.body.policy_ids,["bootstrap-policy"]);assert.deepEqual(plan.wallet.body.additional_signers,[]);
 assert.equal(plan.wallet.body.owner_id,identity.adminId);assert.equal(plan.providerMutation,false);
});
test("Privy bootstrap reconciliation uses GET only, stable IDs and exact deny-all snapshots",async()=>{
 const f=fixture(),identity={appId:"fixture-app",agentId:"2",owner:f.owner.address,adminId:"fixture-admin"},policyId="bootstrap-policy";
 const plan=buildBootstrapRequests({...identity,policyId});
 const policy={...plan.policy.body,id:policyId};
 const wallet={...plan.wallet.body,id:"bootstrap-wallet",address:f.binding.gasWallet,exported_at:null,imported_at:null,archived_at:null};
 const env={VERION_BOOTSTRAP_READONLY_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",STANDARD_PRIVY_APP_ID:identity.appId,STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID:identity.adminId,STANDARD_PRIVY_READONLY_APP_SECRET:"fixture-only"};
 const calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push(url);assert.equal(options.method,"GET");assert.equal(options.redirect,"error");
  assert.ok(url==="https://api.privy.io/v1/policies/"+policyId||url==="https://api.privy.io/v1/wallets/ext_wal_"+plan.externalId);
  return {ok:true,text:async()=>JSON.stringify(url.includes("/policies/")?policy:wallet)};
 };
 const args={identity,policyId,env,fetchImpl};
 const result=await reconcilePrivyBootstrap(args);
 assert.equal(result.status,"bootstrap_reconciliation_observed");assert.equal(result.walletId,wallet.id);assert.equal(result.providerEnforcementVerified,false);assert.equal(result.providerMutation,false);assert.equal(calls.length,4);
 for(const patch of [{SETTLEMENT_PAUSED:"false"},{STANDARD_PRIVY_CREDENTIAL_SCOPE:"write"},{VERION_BOOTSTRAP_READONLY_ENABLED:"false"},{PAYMENT_EXECUTION_ENABLED:"true"}]){
  assert.equal((await reconcilePrivyBootstrap({...args,env:{...env,...patch}})).status,"bootstrap_reconciliation_blocked");
 }
 assert.equal(calls.length,4);
 for(const patch of [{additional_signers:[{signer_id:"unexpected"}]},{policy_ids:["other"]},{external_id:"wrong"},{exported_at:"2026-12-19"},{owner_id:"other"}])assert.throws(()=>verifyBootstrapSnapshots({identity,policyId,policy,wallet:{...wallet,...patch}}));
 assert.throws(()=>verifyBootstrapSnapshots({identity,policyId,policy:{...policy,rules:[{name:"Unexpected permission",method:"eth_signTransaction",conditions:[],action:"ALLOW"}]},wallet}));
 assert.equal((await reconcilePrivyBootstrap({...args,fetchImpl:async()=>({ok:false,status:404})})).status,"bootstrap_reconciliation_blocked");
 let n=0;
 assert.equal((await reconcilePrivyBootstrap({...args,fetchImpl:async(url)=>({ok:true,text:async()=>JSON.stringify(url.includes("/policies/")?policy:{...wallet,id:++n===1?wallet.id:"different"})})})).status,"bootstrap_reconciliation_blocked");
});

import {projectAgentPaymentSetup,readAgentPaymentSetup} from "./agent-payment-setup-status.mjs";
test("agent setup status never promotes historical wallet identity into live readiness",()=>{
 const f=fixture(),owner=f.owner.address,agentId="2";
 const empty=projectAgentPaymentSetup({agentId,owner,legacy:null,feeReviews:[],settlementPaused:true});
 assert.equal(empty.legacyWalletStatus,"not_recorded");assert.equal(empty.feeWalletStatus,"not_recorded");
 const b=normalizeFeeIdentity(f.binding,f.legacy),reviewed=projectAgentPaymentSetup({agentId,owner,legacy:{agentId,provider:"privy",state:"identity_reviewed",owner},feeReviews:[{binding:b}],settlementPaused:true});
 assert.equal(reviewed.legacyWalletStatus,"historical_review_recorded");
 assert.equal(reviewed.feeWalletStatus,"historical_job_review_recorded");
 assert.equal(reviewed.historicalJobReviews,1);
 for(const k of ["paymentAuthorized","broadcast","retryAllowed","executionReady","provisioningEnabled","providerEnforcementVerified","spendingPolicyVerified"])assert.equal(reviewed[k],false);
 for(const k of ["owner","binding","walletId","policyId","gasWallet","signature"])assert.equal(Object.hasOwn(reviewed,k),false);
 assert.throws(()=>projectAgentPaymentSetup({agentId:"3",owner,legacy:null,feeReviews:[{binding:b}],settlementPaused:true}));
 assert.throws(()=>projectAgentPaymentSetup({agentId,owner:Wallet.createRandom().address,legacy:null,feeReviews:[{binding:b}],settlementPaused:true}));
 assert.throws(()=>projectAgentPaymentSetup({agentId,owner,legacy:null,feeReviews:[{binding:b},{binding:b}],settlementPaused:true}));
 assert.throws(()=>projectAgentPaymentSetup({agentId,owner,legacy:null,feeReviews:[],settlementPaused:false}));
});
test("read-only setup API requires canonical owner, paused gates and a read-only database transaction",async()=>{
 const owner=Wallet.createRandom().address,head={number:100,hash:"0x"+"ab".repeat(32),timestamp:1700000000};
 const env={VERION_AGENT_PAYMENT_SETUP_READONLY_ENABLED:"true",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false"};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>head};
 const vault={getAddress:async()=>d.vault,agents:async()=>({owner})};
 const queries=[];let released=0,connected=0;
 const client={query:async(q)=>{queries.push(q);if(q==="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"||q==="ROLLBACK"||q.startsWith("SET LOCAL ")||q.startsWith("SELECT "))return {rows:[]};throw Error("Unexpected query");},release(){released++;}};
 const pool={connect:async()=>{connected++;return client;}};
 const args={pool,provider,vault,agentId:"2",sessionOwner:owner,env};
 const result=await readAgentPaymentSetup(args);
 assert.equal(result.status,"payment_setup_review_only");assert.equal(result.provisioningEnabled,false);assert.equal(result.owner,owner.toLowerCase());assert.equal(result.feeWalletObservation.status,"not_recorded");assert.equal(result.feeWalletObservation.wallets.length,0);assert.equal(result.feeWalletObservation.paymentAuthorized,false);
 assert.equal(queries[0],"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");assert.equal(queries.at(-1),"ROLLBACK");assert.equal(released,1);
 for(const patch of [{VERION_AGENT_PAYMENT_SETUP_READONLY_ENABLED:"false"},{SETTLEMENT_PAUSED:"false"},{PAYMENT_EXECUTION_ENABLED:"true"},{SETTLEMENT_EXECUTION_ENABLED:"true"}])await assert.rejects(()=>readAgentPaymentSetup({...args,env:{...env,...patch}}));
 await assert.rejects(()=>readAgentPaymentSetup({...args,sessionOwner:Wallet.createRandom().address}));
 assert.equal(connected,1);
});

import {bootstrapOwnerMessage,verifyBootstrapOwnerRequest,createRestrictedBootstrapWallet} from "./agent-wallet-bootstrap-create.mjs";
test("restricted wallet creation requires exact owner approval and committed claim, never retries an ambiguous POST",async()=>{
 const f=fixture(),now=1000,request={requestId:"81000000-0000-4000-8000-000000000111",agentId:"8",owner:f.owner.address,appId:"fixture-app",adminId:"fixture-admin",policyId:"bootstrap-policy",expiresAt:1600};
 const signature=await f.owner.signMessage(bootstrapOwnerMessage(request)),sessionOwner=f.owner.address,s=verifyBootstrapOwnerRequest({request,signature,sessionOwner,now}),plan=buildBootstrapRequests(request);
 const dbUrl="postgresql://fixture@postgres-f-so.railway.internal/railway";
 const env={VERION_BOOTSTRAP_CREATE_ENABLED:"true",VERION_BOOTSTRAP_CREATE_RELEASE:"single-wallet-no-funds-v1",RAILWAY_SERVICE_NAME:"nevocops-wallet-provisioner",SETTLEMENT_PAUSED:"true",PAYMENT_EXECUTION_ENABLED:"false",SETTLEMENT_EXECUTION_ENABLED:"false",VERION_BOOTSTRAP_APPROVED_REQUEST_DIGEST:s.requestDigest,VERION_BOOTSTRAP_APPROVED_AGENT_ID:s.agentId,VERION_BOOTSTRAP_APPROVED_POLICY_ID:s.policyId,STANDARD_PRIVY_APP_ID:s.appId,STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID:s.adminId,ROBINHOOD_DATABASE_URL:dbUrl,VERION_BOOTSTRAP_APP_SECRET:"synthetic-write-only",STANDARD_PRIVY_READONLY_APP_SECRET:"synthetic-read-only"};
 const head={hash:"fixture-block",number:1};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>head,getBalance:async()=>0n};
 const vault={getAddress:async()=>d.vault,agents:async()=>({owner:sessionOwner})};
 function harness({timeout=false}={}){
  let exists=false,inserted=false,committed=false,posts=0;
  const observations=[];
  const policy={...plan.policy.body,id:s.policyId};
  const wallet={...plan.wallet.body,id:"fixture-wallet",address:f.binding.gasWallet,exported_at:null,imported_at:null,archived_at:null};
  const client={query:async(q)=>{
   if(q.startsWith("SELECT EXISTS"))return {rows:[{conflict:false}]};
   if(q.startsWith("INSERT INTO nevo_robinhood.agent_wallet_bootstrap_claims")){
    if(inserted)return {rowCount:0};inserted=true;return {rowCount:1};
   }
   if(q==="COMMIT")committed=true;
   return {rows:[]};
  },release(){}};
  const pool={options:{connectionString:dbUrl},connect:async()=>client,query:async(q)=>{observations.push(q);return {rowCount:1};}};
  const fetchImpl=async(url,opt)=>{
   if(opt.method==="POST"){
    assert.equal(committed,true);assert.equal(url,"https://api.privy.io/v1/wallets");assert.equal(opt.headers["privy-idempotency-key"],s.requestDigest);
    assert.deepEqual(JSON.parse(opt.body),plan.wallet.body);posts++;
    if(timeout)throw Error("ambiguous network timeout");
    exists=true;return {ok:true,text:async()=>JSON.stringify(wallet)};
   }
   assert.equal(opt.method,"GET");
   if(url.includes("/policies/"))return {ok:true,text:async()=>JSON.stringify(policy)};
   assert.equal(url,"https://api.privy.io/v1/wallets/ext_wal_"+s.externalId);
   return exists?{ok:true,text:async()=>JSON.stringify(wallet)}:{ok:false,status:404};
  };
  return {pool,fetchImpl,observations,posts:()=>posts};
 }
 const good=harness(),args={...good,provider,vault,request,signature,sessionOwner,env,clock:()=>now*1000};
 for(const patch of [{VERION_BOOTSTRAP_CREATE_ENABLED:"false"},{VERION_BOOTSTRAP_APPROVED_REQUEST_DIGEST:"other"},{SETTLEMENT_PAUSED:"false"},{RAILWAY_SERVICE_NAME:"nevocops-engine"},{VERION_BOOTSTRAP_APP_SECRET:env.STANDARD_PRIVY_READONLY_APP_SECRET}])assert.equal((await createRestrictedBootstrapWallet({...args,env:{...env,...patch}})).status,"wallet_bootstrap_blocked");
 assert.equal((await createRestrictedBootstrapWallet({...args,sessionOwner:Wallet.createRandom().address})).status,"wallet_bootstrap_blocked");
 assert.equal(good.posts(),0);
 const result=await createRestrictedBootstrapWallet(args);
 assert.equal(result.status,"bootstrap_wallet_observed");assert.equal(result.walletCreated,true);assert.equal(result.paymentAuthorized,false);assert.equal(good.posts(),1);
 await createRestrictedBootstrapWallet(args);assert.equal(good.posts(),1);
 const bad=harness({timeout:true}),badArgs={...args,...bad};
 assert.equal((await createRestrictedBootstrapWallet(badArgs)).status,"bootstrap_reconciliation_required");
 assert.equal((await createRestrictedBootstrapWallet(badArgs)).status,"bootstrap_claim_exists_no_retry");
 assert.equal(bad.posts(),1);assert.ok(bad.observations.some(q=>q.includes("'uncertain'")));
});
