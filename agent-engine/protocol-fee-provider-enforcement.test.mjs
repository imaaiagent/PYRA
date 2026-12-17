import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {buildFeeEnforcementCases} from "./protocol-fee-enforcement-review.mjs";
import {feeSyntheticRequest,probeFeeProviderEnforcement} from "./protocol-fee-provider-enforcement.mjs";
test("probe request formatter accepts only named intrinsic-invalid cases",()=>{
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),old=Wallet.createRandom();
 const legacy={walletId:"old-wallet",policyId:"old-policy",signerId:"old-signer",gasWallet:old.address};
 const binding={jobId:"81000000-0000-4000-8000-000000000099",agentId:"2",owner:owner.address,gasWallet:gas.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:"10000000000000",feeWei:"20000000000",appId:"app",walletId:"fee-wallet",policyId:"fee-policy",signerId:"fee-signer",policyOwnerId:"admin",policyDigest:"0x"+"11".repeat(32),walletDigest:"0x"+"22".repeat(32)};
 for(const c of buildFeeEnforcementCases({binding,legacy})){
  const req=feeSyntheticRequest({binding,legacy,caseName:c.name});
  const t=req.params.transaction;
  assert.equal(req.method,"eth_signTransaction");assert.equal(t.gas_limit,"0x1");
  assert.equal(t.chain_id,c.tx.chainId);assert.equal(t.to,c.tx.to);assert.equal(BigInt(t.value),c.tx.value);assert.equal(t.data,c.tx.data);
  assert.equal(t.nonce,"0x0");assert.equal(t.max_fee_per_gas,"0x1");assert.equal(t.max_priority_fee_per_gas,"0x0");
 }
 assert.throws(()=>feeSyntheticRequest({binding,legacy,caseName:"arbitrary_transaction"}));
});
test("production probe refuses absent or changed approval and any live execution flag before external access",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected external access")};
 const now=1000000,approval={action:"synthetic-fee-wallet-sign-only",jobId:"03cdefa7-c96b-47c7-aa89-5ec5915d4a4a",walletId:"qqc98bqwoawn60bpp44dd3v0",expiresAt:now+10000};
 const env={VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED:"true",VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ACK:"unfunded-intrinsic-invalid-only-v1",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only"};
 const args={pool:{connect:fail},provider:{getNetwork:fail},fetchImpl:fail,clock:()=>now};
 for(const input of [{env:{}},{env},{env,approval:{...approval,walletId:"old"}},{env,approval:{...approval,action:"payment"}},{env,approval:{...approval,jobId:"other"}},...["VERION_PROTOCOL_FEE_BROADCAST_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED"].map(k=>({env:{...env,[k]:"true"},approval}))]){
  const r=await probeFeeProviderEnforcement({...args,...input});assert.equal(r.status,"disabled");assert.equal(r.broadcast,false);assert.equal(r.paymentAuthorized,false);
 }
 for(const a of [{...approval,expiresAt:now},{...approval,expiresAt:now+300001},approval]){
  const r=await probeFeeProviderEnforcement({...args,env,approval:a});assert.equal(r.status,"synthetic_probe_blocked");assert.equal(r.stage,"gate");
 }
 assert.equal(calls,0);
});
