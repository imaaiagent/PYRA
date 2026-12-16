import test from "node:test";import assert from "node:assert/strict";
import {inspectStandardPrivyReadOnly,privySnapshotDigest} from "./standard-privy-readonly.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
const a=n=>"0x"+String(n).repeat(40);
function fixture(){
 const binding={agentId:"2",owner:a(1),vault:a(2),gasWallet:a(3),appId:"app-test",walletId:"wallet-test",policyId:"policy-test"};
 binding.externalId=standardPrivyExternalId(binding);
 const wallet={id:binding.walletId,external_id:binding.externalId,chain_type:"ethereum",address:binding.gasWallet,owner_id:"owner-test",policy_ids:[binding.policyId],additional_signers:[]};
 const policy={id:binding.policyId,chain_type:"ethereum",rules:[{name:"fixture, not an evaluated policy",method:"eth_signTransaction",action:"ALLOW",conditions:[]}]};
 binding.policyDigest=privySnapshotDigest(policy);
 const state={wallet,policy,requests:[],fail:false,change:false};
 const env={STANDARD_PRIVY_READONLY_ENABLED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_APP_ID:binding.appId,STANDARD_PRIVY_TEST_AGENT_ID:binding.agentId,STANDARD_PRIVY_TEST_WALLET_ID:binding.walletId,STANDARD_PRIVY_TEST_POLICY_ID:binding.policyId};
 const args={binding,expectedOwnerId:wallet.owner_id,expectedWalletDigest:privySnapshotDigest(wallet),appSecret:"fixture-secret",env,fetchImpl:async(url,opts)=>{state.requests.push({url,method:opts.method});assert.equal(opts.method,"GET");assert.equal(opts.redirect,"error");assert.equal(opts.headers["privy-app-id"],binding.appId);const body=url.endsWith("/wallet-test")?state.wallet:state.policy;return {ok:!state.fail,text:async()=>JSON.stringify(state.change&&state.requests.length===4?{...body,changed:true}:body)};}};
 return {args,state};
}
test("matching snapshots provide evidence only and never grant execution",async()=>{const f=fixture(),r=await inspectStandardPrivyReadOnly(f.args);assert.deepEqual(r,{status:"provider_snapshots_match",walletIdentityObserved:true,policySnapshotMatches:true,providerPolicyVerified:false,credentialScopeVerified:false,paymentAuthorized:false,broadcast:false});assert.equal(f.state.requests.length,4);assert.ok(f.state.requests.every(x=>x.url.startsWith("https://api.privy.io/v1/")&&x.method==="GET"));assert.equal(privySnapshotDigest({b:1,a:2}),privySnapshotDigest({a:2,b:1}));});
test("disabled, wrong identity, changed policy, extra signer, network error and drift fail closed",async()=>{for(const change of [{STANDARD_PRIVY_READONLY_ENABLED:"false"},{STANDARD_PRIVY_CREDENTIAL_SCOPE:"full"},{STANDARD_AGENT_EXECUTION_ENABLED:"true"},{STANDARD_PRIVY_TEST_WALLET_ID:"wrong"}]){const f=fixture();await assert.rejects(inspectStandardPrivyReadOnly({...f.args,env:{...f.args.env,...change}}));assert.equal(f.state.requests.length,0);}for(const mutate of [s=>s.wallet.owner_id="wrong",s=>s.wallet.policy_ids.push("another"),s=>s.wallet.additional_signers.push({signer_id:"wrong"}),s=>s.policy.rules=[],s=>s.policy.rules[0].action="DENY",s=>s.fail=true,s=>s.change=true]){const f=fixture();mutate(f.state);await assert.rejects(inspectStandardPrivyReadOnly(f.args),{message:"Privy read-only inspection unavailable"});}});
