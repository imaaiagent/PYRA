import test from "node:test";
import assert from "node:assert/strict";
import {feeRouteIdentity as d,buildFeePolicyPlan,inspectFeePolicyPlan,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
const terms={rewardWei:"10000000000000",feeWei:"20000000000",routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash};
const ids={policyId:"fee-policy",legacyPolicyId:"legacy-policy",expectedOwnerId:"policy-admin"};
test("exact fee policy is separate, read-only and narrowly scoped",()=>{
 const p=buildFeePolicyPlan(terms);
 assert.equal(p.rules.length,1);
 assert.deepEqual(p.rules[0].conditions.slice(0,3).map(x=>[x.field,x.operator,x.value]),[["to",d.routeAddress],["chain_id","eq","4663"],["value","eq",terms.feeWei]].map((x,i)=>i===0?["to","eq",d.routeAddress]:x));
 assert.equal(p.rules[0].conditions[3].value,"settleWithFee");
 assert.equal(p.rules[0].conditions[3].abi[0].stateMutability,"payable");
 assert.equal(p.broadcast,false);assert.equal(p.paymentAuthorized,false);
 const policy={id:ids.policyId,owner_id:ids.expectedOwnerId,chain_type:p.chain_type,version:p.version,rules:p.rules};
 assert.equal(inspectFeePolicyPlan(policy,{...ids,...terms}).rulesMatch,true);
 assert.equal(inspectFeePolicyPlan(policy,{...ids,...terms}).providerEnforcementVerified,false);
 for(const mutate of [x=>x.rules.push(x.rules[0]),x=>x.rules[0].conditions[2].value="0",x=>x.rules[0].conditions[0].value=d.router,x=>x.rules[0].conditions[3].value="settle",x=>x.rules[0].action="DENY",x=>x.owner_id="other"]){
  const altered=structuredClone(policy);mutate(altered);assert.equal(inspectFeePolicyPlan(altered,{...ids,...terms}).rulesMatch,false);
 }
 assert.equal(inspectFeePolicyPlan(policy,{...ids,...terms,legacyPolicyId:ids.policyId}).rulesMatch,false);
});
test("zero, wrong fee, wrong target and wrong hash are rejected",()=>{
 for(const change of [{feeWei:"0"},{feeWei:"20000000001"},{rewardWei:"499"},{routeAddress:d.router},{routeCodeHash:d.routerCodeHash},{rewardWei:"-1"},{rewardWei:"1e18"}]){
  assert.throws(()=>buildFeePolicyPlan({...terms,...change}));
 }
});
test("release verifier rejects wrong network before further reads",async()=>{
 await assert.rejects(verifyFeeRouteRelease({getNetwork:async()=>({chainId:1n})}),/verification failed/);
});
test("release verifier fails closed on absent canonical receipt",async()=>{
 await assert.rejects(verifyFeeRouteRelease({getNetwork:async()=>({chainId:4663n}),getBlock:async()=>({number:d.deploymentBlock+100,hash:"0x01"}),getTransaction:async()=>null,getTransactionReceipt:async()=>null}),/verification failed/);
});
