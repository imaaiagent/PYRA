import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,ZeroAddress} from "ethers";
import {ownerSetupStatus,ownerOperatorDiagnostics} from "./owner-setup-status.mjs";
import {settlementPolicyMessage} from "./settlement-policy.mjs";
async function fixture(){
 const owner=Wallet.createRandom(),operator=Wallet.createRandom().address,now=1700000000;
 const agent={id:"2",owner:owner.address,operator,balanceWei:"100",maxPaymentWei:"10",dailyLimitWei:"30"};
 const policy={agentId:"2",operator,enabled:true,maxPaymentWei:"10",dailyBudgetWei:"20",totalBudgetWei:"30",maxGasWei:"10",nonce:now,validUntil:now+60};
 const consent={owner:owner.address,policy,nonce:now,signature:await owner.signMessage(settlementPolicyMessage(policy))};
 return {owner,args:{agent,runtime:{config:{enabled:true}},consent,now}};
}
test("owner setup reports signed consent without exposing signatures or enabling payments",async()=>{
 const {args}=await fixture(),s=ownerSetupStatus(args);assert.equal(s.consentStatus,"active");assert.equal(s.budget.totalBudgetWei,"30");assert.equal(s.paymentAuthorized,false);assert.equal(s.publicExecutionAvailable,false);assert.equal(s.signerReadiness,"not_checked");assert.equal(s.runtime,"enabled");assert.equal(s.dedicatedOperator,true);assert.equal(JSON.stringify(s).includes(args.consent.signature),false);
});
test("owner setup fails closed on expired, tampered, mismatched, or revoked policy",async()=>{
 for(const [mutate,status] of [[f=>{f.args.now+=61},"expired"],[f=>{f.args.consent.policy.totalBudgetWei="31"},"invalid"],[f=>{f.args.agent.operator=ZeroAddress},"policy_mismatch"],[f=>{f.args.agent.dailyLimitWei="15"},"policy_mismatch"],[f=>{f.args.agent.id="3"},"invalid"],[f=>{f.args.consent.owner=Wallet.createRandom().address},"invalid"],[async f=>{const p=f.args.consent.policy;p.enabled=false;p.maxPaymentWei=p.dailyBudgetWei=p.totalBudgetWei=p.maxGasWei="0";f.args.consent.signature=await f.owner.signMessage(settlementPolicyMessage(p));},"revoked"]]){
 const f=await fixture();await mutate(f);const s=ownerSetupStatus(f.args);assert.equal(s.consentStatus,status);assert.equal(s.budget,null);assert.equal(s.paymentAuthorized,false);
 }
});
test("empty and paused profiles are distinguished; zero funding is not ready",async()=>{
 const {args}=await fixture();args.consent=null;args.agent.balanceWei="0";args.runtime={config:{enabled:false}};assert.equal(ownerSetupStatus(args).runtime,"paused");assert.equal(ownerSetupStatus(args).funded,false);args.runtime=null;assert.equal(ownerSetupStatus(args).runtime,"not_configured");
});

test("operator diagnostics use canonical read-only chain data without asserting signer readiness",async()=>{
 const {args}=await fixture(),{agent}=args;
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>({number:12,hash:"block"}),getCode:async(a,b)=>{assert.equal(a,agent.operator);assert.equal(b,12);return "0x";},getBalance:async(a,b)=>{assert.equal(a,agent.operator);assert.equal(b,12);return 5n;}};
 const d=await ownerOperatorDiagnostics({provider,agent});assert.deepEqual(d,{status:"gas_present",gasBalanceWei:"5",accountType:"eoa",signerReadiness:"not_checked",blockNumber:12});
 for(const [overrides,status,type] of [[{getBalance:async()=>0n},"no_gas","eoa"],[{getCode:async()=>"0xef0100"+"ab".repeat(20)},"gas_present","delegated"],[{getCode:async()=>"0x6000"},"contract_operator","contract"],[{getBalance:async()=>{throw Error("private RPC error");}},"unavailable",null],[{getNetwork:async()=>({chainId:1n})},"unavailable",null]]){
 const result=await ownerOperatorDiagnostics({provider:{...provider,...overrides},agent});assert.equal(result.status,status);assert.equal(result.accountType,type);assert.equal(result.signerReadiness,"not_checked");
 }
 let n=0;assert.equal((await ownerOperatorDiagnostics({provider:{...provider,getBlock:async()=>({number:12,hash:String(n++)})},agent})).status,"unavailable");
 assert.equal((await ownerOperatorDiagnostics({provider:{},agent:{...agent,operator:agent.owner}})).status,"owner_wallet_disallowed");
 assert.equal((await ownerOperatorDiagnostics({provider:{},agent:{...agent,operator:ZeroAddress}})).status,"not_configured");
});
