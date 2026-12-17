import test from "node:test";
import assert from "node:assert/strict";
import {prepareFeeProvisioningPlan,inspectFeeReleaseConfiguration} from "./protocol-fee-provisioning-plan.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const jobId="81000000-0000-4000-8000-000000000201";
test("provisioning plan is exact-job, owned, sign-only and never activates execution",()=>{
 const r=prepareFeeProvisioningPlan({jobId,rewardWei:"10000000000000",policyOwnerId:"admin",legacyPolicyId:"legacy"});
 assert.equal(r.feeWei,"20000000000");assert.equal(r.policy.owner_id,"admin");assert.equal(r.policy.rules.length,1);assert.equal(r.policy.rules[0].method,"eth_signTransaction");assert.equal(r.broadcast,false);assert.equal(r.paymentAuthorized,false);
 for(const change of [{jobId:"bad"},{rewardWei:"499"},{policyOwnerId:""},{legacyPolicyId:""}])assert.throws(()=>prepareFeeProvisioningPlan({jobId,rewardWei:"10000000000000",policyOwnerId:"admin",legacyPolicyId:"legacy",...change}));
});
test("configuration diagnostics deny missing and legacy identities, never leak credential values",()=>{
 const env={SETTLEMENT_PAUSED:"true",VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash,VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,ROUTER_ADDRESS:d.router,ROUTER_CODE_HASH:d.routerCodeHash,ROBINHOOD_VAULT_ADDRESS:d.vault,VERION_PROTOCOL_FEE_TEST_JOB_ID:jobId,VERION_PROTOCOL_FEE_POLICY_ID:"fee-policy",STANDARD_PRIVY_TEST_POLICY_ID:"legacy-policy",VERION_PROTOCOL_FEE_WALLET_ID:"fee-wallet",STANDARD_PRIVY_TEST_WALLET_ID:"legacy-wallet",VERION_PROTOCOL_FEE_RUNTIME_SIGNER_ID:"fee-signer",STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID:"legacy-signer",STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID:"admin",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_READONLY_APP_SECRET:"test-secret-not-for-output",VERION_PROTOCOL_FEE_POLICY_DIGEST:"0x"+"11".repeat(32),VERION_PROTOCOL_FEE_WALLET_DIGEST:"0x"+"22".repeat(32)};
 const r=inspectFeeReleaseConfiguration(env);
 assert.equal(r.status,"configuration_present_review_required");assert.equal(r.executionReady,false);assert.doesNotMatch(JSON.stringify(r),/test-secret/);
 assert.equal(inspectFeeReleaseConfiguration({}).status,"configuration_blocked");
 for(const change of [{VERION_PROTOCOL_FEE_POLICY_ID:"legacy-policy"},{VERION_PROTOCOL_FEE_WALLET_ID:"legacy-wallet"},{VERION_PROTOCOL_FEE_RUNTIME_SIGNER_ID:"admin"},{VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"},{SETTLEMENT_PAUSED:"false"},{VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.router}])assert.equal(inspectFeeReleaseConfiguration({...env,...change}).status,"configuration_blocked");
});
