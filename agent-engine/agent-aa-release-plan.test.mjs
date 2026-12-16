import test from "node:test";import assert from "node:assert/strict";import {Interface,keccak256} from "ethers";
import {probeBundler,probeConfiguredBundler} from "./agent-aa-capability.mjs";import {ENTRYPOINT_V08} from "./agent-aa-preflight.mjs";
import {quoteAgentCosts,planExistingVaultMigration} from "./agent-aa-release-plan.mjs";
const a=i=>"0x"+String(i).repeat(40),pin=keccak256("0x6000"),block={number:100,hash:"0x"+"ab".repeat(32)};
test("probe only calls read methods",async()=>{const calls=[];const r=await probeBundler({provider:{getNetwork:async()=>({chainId:4663n}),getBlock:async()=>block,getCode:async()=>"0x6000"},bundler:{send:async m=>{calls.push(m);return m==="eth_chainId"?"0x1237":[ENTRYPOINT_V08];}}});assert.equal(r.status,"bundler_methods_observed");assert.deepEqual(calls,["eth_chainId","eth_supportedEntryPoints"]);});
test("unavailable bundler is not a pass",async()=>{const r=await probeBundler({provider:{getNetwork:async()=>({chainId:4663n}),getBlock:async()=>block,getCode:async()=>"0x6000"},bundler:{send:async()=>{throw Error("unsupported")}}});assert.equal(r.status,"bundler_unavailable");});
test("quote separates worker reward and gas from opt-in fee",()=>{const q=quoteAgentCosts({rewardWei:10000n,maximumGasWei:100n,feeBps:100,ownerMaxFeeWei:100n,ownerTotalCapWei:10200n});assert.equal(q.totalWei,10200n);assert.equal(q.workerRewardWei,10000n);assert.equal(q.withinOwnerCaps,true);assert.equal(q.collectionSupported,false);});
const observed={chainId:4663,unresolvedPayments:0,unresolvedVouchers:0,unresolvedUserOps:0,legacyBroadcastDisabled:true,reviewedCode:true,owner:a(1),operator:a(4),predictedAccount:a(2),routerCodeHash:pin,vaultBalanceWei:100n,gasEscrowWei:5n,vaultDailyLimitWei:20n,vaultMaxPaymentWei:10n,accountDeployed:false};
const base={owner:a(1),account:a(2),factory:a(3),router:a(4),vault:a(5),verifier:a(6),sessionKey:a(7),payer:2n,recipients:[1n],routerCodeHash:pin,now:100,expiresAt:1000,rewardPerJob:10n,dailyReward:20n,totalReward:20n,maxGas:5n,totalGas:10n,observed};
test("migration leaves vault operator and principal unchanged, excludes deposits",()=>{const p=planExistingVaultMigration(base);assert.equal(p.transactions.length,4);assert.equal(p.vaultFundsMoved,false);assert.equal(p.accountFundingIncluded,false);assert.ok(p.transactions.every(t=>t.value==="0"&&t.to!==base.vault));const abi=new Interface(["function withdrawGas(uint256,uint256)"]);assert.deepEqual(Array.from(abi.decodeFunctionData("withdrawGas",p.transactions[1].data)),[2n,5n]);});
test("unresolved voucher, fee or increased spending caps block plan",()=>{assert.throws(()=>planExistingVaultMigration({...base,observed:{...observed,unresolvedVouchers:1}}));assert.throws(()=>planExistingVaultMigration({...base,feeBps:100}));assert.throws(()=>planExistingVaultMigration({...base,rewardPerJob:11n}));});

test("configured probe prefers dedicated bundler without exposing URL or error",async()=>{
 const seen=[],closed=[];const env={ROBINHOOD_RPC_URL:"https://rpc.example/private",ROBINHOOD_BUNDLER_URL:"https://bundler.example/secret"};
 const makeRpc=url=>{seen.push(url);return {destroy:()=>closed.push(url)}};
 const r=await probeConfiguredBundler(env,{makeRpc,probe:async()=>{throw Error(env.ROBINHOOD_BUNDLER_URL)}});
 assert.deepEqual(seen,[env.ROBINHOOD_RPC_URL,env.ROBINHOOD_BUNDLER_URL]);assert.equal(closed.length,2);
 assert.deepEqual(r,{status:"rpc_probe_unavailable",source:"dedicated_bundler",paymentAuthorized:false,broadcast:false});
});
test("existing RPC may provide bundler capabilities without additional service",async()=>{
 const seen=[];const env={ROBINHOOD_RPC_URL:"https://rpc.example/private"};
 const r=await probeConfiguredBundler(env,{makeRpc:url=>{seen.push(url);return {destroy(){}}},probe:async()=>({status:"bundler_methods_observed"})});
 assert.deepEqual(seen,[env.ROBINHOOD_RPC_URL,env.ROBINHOOD_RPC_URL]);assert.equal(r.source,"configured_rpc");assert.equal(r.status,"bundler_methods_observed");assert.equal(r.broadcast,false);
});
