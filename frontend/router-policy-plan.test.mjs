import test from "node:test";
import assert from "node:assert/strict";
import {Interface,parseEther,ZeroAddress} from "ethers";
import {buildRouterPolicyPlan,buildExistingRouterRenewal} from "./src/router-policy-plan.js";
const args={agentId:"1",owner:"0x"+"11".repeat(20),router:"0x"+"22".repeat(20),vault:"0x"+"33".repeat(20),verifier:"0x"+"44".repeat(20),max:"0.00001",daily:"0.00003",total:"0.0001",hours:24,recipients:["10","2"],chainId:4663n,blockTimestamp:1000};
test("review plan encodes exact zero-value owner transactions in safe order",()=>{
 const p=buildRouterPolicyPlan(args);assert.equal(p.paymentAuthorized,false);assert.deepEqual(p.workers,["2","10"]);assert.equal(p.transactions[0].to,args.router);assert.equal(p.transactions[1].to,args.vault);assert.ok(p.transactions.every(t=>t.value==="0x0"));
 const abi=new Interface(["function configure(uint256,(address,uint256,uint256,uint256,uint256),uint256[])","function setPolicy(uint256,address,uint256,uint256)"]);
 const [id,t,w]=abi.decodeFunctionData("configure",p.transactions[0].data);assert.equal(id,1n);assert.equal(t[1],parseEther(args.max));assert.equal(t[3],parseEther(args.total));assert.deepEqual([...w],[2n,10n]);
 assert.deepEqual([...abi.decodeFunctionData("setPolicy",p.transactions[1].data)],[1n,args.router,parseEther(args.daily),parseEther(args.max)]);
});
test("reject wrong chain, shared roles, self, duplicate, oversized caps and invalid expiry",()=>{for(const changes of [{chainId:1n},{verifier:args.owner},{recipients:["1"]},{recipients:["2","2"]},{max:"0.001"},{daily:"0.1"},{total:"0.001"},{hours:169},{agentId:"0"}])assert.throws(()=>buildRouterPolicyPlan({...args,...changes}));});

test("optional owner-funded gas preview encodes bounded escrow deposit before vault authorization",()=>{const gas={relayer:"0x"+"55".repeat(20),bounty:"0.000005",total:"0.00002",funding:"0.00001"},p=buildRouterPolicyPlan({...args,gas});assert.equal(p.gasPlan.model,"fixed_success_bounty");assert.equal(p.transactions.length,3);assert.equal(BigInt(p.transactions[1].value),parseEther(gas.funding));assert.equal(p.transactions[2].to,args.vault);for(const change of [{relayer:args.verifier},{bounty:"0.001"},{funding:"0.000001"},{total:"0.1"}])assert.throws(()=>buildRouterPolicyPlan({...args,gas:{...gas,...change}}));});

test("revoked existing router renewal is exactly one owner transaction and cannot expand existing vault allowance",()=>{
 const plan=buildRouterPolicyPlan({...args,agentId:"2",recipients:["1"],max:"0.00001",daily:"0.00001",total:"0.00001"}),amount=parseEther("0.00001");
 const x={plan,agent:{owner:args.owner,operator:args.router,balance:amount,maxPayment:amount,dailyLimit:amount,day:0n,spent:0n},policy:{owner:ZeroAddress,epoch:2n},gasPolicy:{relayer:ZeroAddress,bounty:0n,totalLimit:0n,spent:0n},escrow:5000000000000n,timestamp:1000};
 const p=buildExistingRouterRenewal(x);assert.equal(p.mode,"existing_router_renewal");assert.deepEqual(p.transactions,[plan.transactions[0]]);assert.equal(p.paymentAuthorized,false);
 for(const change of [{escrow:1n},{policy:{owner:args.owner,epoch:2n}},{agent:{...x.agent,maxPayment:1n}},{agent:{...x.agent,spent:1n}},{gasPolicy:{...x.gasPolicy,bounty:1n}},{plan:{...plan,total:"0.00002"}},{plan:{...plan,workers:["3"]}}])assert.throws(()=>buildExistingRouterRenewal({...x,...change}));
});

import {verifyRenewalReceiptEffect} from "./src/router-activation.js";
test("intermediary renewal is read-only effect recovery, requiring exact owner, receipt and pinned router events",()=>{
 const base=buildRouterPolicyPlan({...args,agentId:"2",recipients:["1"],max:"0.00001",daily:"0.00001",total:"0.00001"}),plan={...base,mode:"existing_router_renewal",transactions:[base.transactions[0]]};
 const hash="0x"+"ab".repeat(32),blockHash="0x"+"cd".repeat(32),amount=parseEther(plan.max);
 const iface=new Interface(["event PolicyConfigured(uint256 indexed payer,uint256 indexed epoch,address indexed verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt)","event RecipientAllowed(uint256 indexed payer,uint256 indexed epoch,uint256 indexed worker)"]);
 const log=(name,values)=>({address:plan.router,...iface.encodeEventLog(iface.getEvent(name),values)});
 const logs=[log("RecipientAllowed",[2n,3n,1n]),log("PolicyConfigured",[2n,3n,plan.verifier,amount,amount,amount,BigInt(plan.expiresAt)])];
 const actual={hash,blockHash,chainId:4663n,from:plan.owner,to:"0x"+"55".repeat(20),value:0n,data:"0x1234"},receipt={hash,blockHash,status:1,logs};
 const input={plan,expectedEpoch:"2",hash,actual,receipt};
 assert.deepEqual(verifyRenewalReceiptEffect(input),{status:"router_effect_observed",directTransactionMatches:false,paymentAuthorized:false});
 for(const change of [{actual:{...actual,from:plan.verifier}},{actual:{...actual,value:1n}},{receipt:{...receipt,status:0}},{receipt:{...receipt,logs:[]}},{receipt:{...receipt,logs:logs.map(l=>({...l,address:actual.to}))}},{expectedEpoch:"3"},{plan:{...plan,workers:["3"]}},{plan:{...plan,transactions:base.transactions}}])assert.throws(()=>verifyRenewalReceiptEffect({...input,...change}));
});

test("expired same-scope policy renews in a single owner transaction without revocation or escrow changes",()=>{
 const amount=parseEther("0.00001"),plan=buildRouterPolicyPlan({...args,agentId:"2",recipients:["1"],max:"0.00001",daily:"0.00001",total:"0.00001"});
 const terms={verifier:plan.verifier,maxPayment:amount,dailyLimit:amount,totalLimit:amount,expiresAt:999n};
 const policy={owner:plan.owner,epoch:5n,terms};
 const x={plan,agent:{owner:plan.owner,operator:plan.router,balance:amount,maxPayment:amount,dailyLimit:amount,day:0n,spent:0n},policy,gasPolicy:{relayer:ZeroAddress,bounty:0n,totalLimit:0n,spent:0n},escrow:5000000000000n,timestamp:1000};
 const p=buildExistingRouterRenewal(x);
 assert.equal(p.mode,"existing_router_renewal");assert.equal(p.expectedEpoch,"5");assert.equal(p.paymentAuthorized,false);assert.deepEqual(p.transactions,[plan.transactions[0]]);assert.equal(p.transactions[0].value,"0x0");
 for(const change of [{expiresAt:1001n},{expiresAt:0n},{verifier:args.vault},{maxPayment:1n},{dailyLimit:1n},{totalLimit:1n}])assert.throws(()=>buildExistingRouterRenewal({...x,policy:{...policy,terms:{...terms,...change}}}));
 assert.throws(()=>buildExistingRouterRenewal({...x,policy:{...policy,owner:args.router}}));
 assert.throws(()=>buildExistingRouterRenewal({...x,gasPolicy:{...x.gasPolicy,bounty:1n}}));
 assert.throws(()=>buildExistingRouterRenewal({...x,agent:{...x.agent,spent:1n}}));
});
