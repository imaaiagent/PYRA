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
