import test from "node:test";
import assert from "node:assert/strict";
import {AbiCoder,Interface,keccak256} from "ethers";
import {INTELLIGENCE_TASK,normalizeIntelligenceTask,executeIntelligenceReport,verifyIntelligenceReport} from "./market-intelligence-report.mjs";
import {V4_MANAGER,V4_STATE_VIEW} from "./v4-pool-report.mjs";
import {V4_INITIALIZE_TOPIC} from "./v4-pool-discovery.mjs";
import {SWAP_TOPIC} from "./v4-swap-volume.mjs";
import {executeJob} from "./worker.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
const a=c=>"0x"+c.repeat(40),h=c=>"0x"+c.repeat(64);
const token=a("2"),key={currency0:a("0"),currency1:token,fee:8388608,tickSpacing:200,hooks:a("3")};
const poolId=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],Object.values(key)));
const task={type:INTELLIGENCE_TASK,token,blockNumber:120,holderAddresses:[a("4")]};
const abi=new Interface(["event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)","event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)","function name() view returns(string)","function symbol() view returns(string)","function decimals() view returns(uint8)","function totalSupply() view returns(uint256)","function balanceOf(address) view returns(uint256)","function owner() view returns(address)","function paused() view returns(bool)","function poolManager() view returns(address)","function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)","function getLiquidity(bytes32) view returns(uint128)"]);
const makeLog=(n,name,args)=>({address:V4_MANAGER,removed:false,blockNumber:n,blockHash:h("a"),transactionHash:h("b"),index:0,...abi.encodeEventLog(name,args)});
const init=makeLog(55,"Initialize",[poolId,...Object.values(key),2n**96n,0]);
const swap=makeLog(60,"Swap",[poolId,a("4"),-10n,20n,2n**96n,100n,0,20000]);
function fixture({hasPool=true,drift=false}={}){
 let supplyReads=0;
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>140,getBlock:async n=>({number:n,hash:h("a"),timestamp:1700000000+n}),getCode:async(addr,n)=>addr===token&&n<50?"0x":"0x6000",getStorage:async()=>h("0"),
 getLogs:async f=>{
  assert.equal(f.address,V4_MANAGER);
  if(!hasPool)return [];
  const logs=f.topics[0]===V4_INITIALIZE_TOPIC?[init]:f.topics[0]===SWAP_TOPIC?[swap]:[];
  return logs.filter(l=>l.blockNumber>=f.fromBlock&&l.blockNumber<=f.toBlock&&f.topics.every((x,i)=>x===null||x.toLowerCase()===l.topics[i]?.toLowerCase()));
 },
 send:async(method,[call,tag])=>{
  assert.equal(method,"eth_call");assert.equal(tag,"0x78");
  const f=abi.getFunction(call.data.slice(0,10));assert.ok(f);
  const values={name:["Test"],symbol:["TEST"],decimals:[6],totalSupply:[drift&&++supplyReads>1?1001n:1000n],balanceOf:[100n],owner:[a("5")],paused:[false],poolManager:[V4_MANAGER],getSlot0:[2n**96n,0,0,20000],getLiquidity:[100n]};
  assert.equal(call.to,["poolManager","getSlot0","getLiquidity"].includes(f.name)?V4_STATE_VIEW:token);
  return abi.encodeFunctionResult(f,values[f.name]);
 }};
}
test("combined report pins all sections and bounded volume to same canonical block",async()=>{
 const out=await executeIntelligenceReport(task,fixture()),r=out.result;
 assert.equal(r.sections.supply.result.totalSupplyRaw,"1000");
 assert.equal(r.sections.holders.result.sampleShareBps,"1000");
 assert.equal(r.sections.security.result.auditStatus,"not_a_security_audit");
 assert.equal(r.sections.markets.length,1);
 assert.equal(r.sections.markets[0].poolId,poolId);
 assert.equal(r.sections.markets[0].volume.result.buySwaps,1);
 assert.equal(r.sections.markets[0].volume.result.fromBlock,55);
 assert.equal(r.availability.volume24h,"not_computed_requires_indexed_coverage");
 assert.equal(r.availability.usdPrice,"not_computed_no_oracle");
 assert.equal(r.paymentAuthorized,false);
 assert.deepEqual(await executeJob(task,fixture()),out);
 assert.equal((await verifyIntelligenceReport(task,out,fixture())).state,"evidence_verified");
});
test("absence is explicitly scoped, not zero market data",async()=>{
 const out=await executeIntelligenceReport({...task,holderAddresses:[]},fixture({hasPool:false}));
 assert.equal(out.result.sections.holders,null);
 assert.deepEqual(out.result.sections.markets,[]);
 assert.equal(out.result.availability.markets,"no_pools_in_launch_window");
 assert.equal(out.result.availability.holders,"not_requested");
});
test("reject invalid scope, changing supply, RPC errors and modified evidence",async()=>{
 assert.throws(()=>normalizeIntelligenceTask({...task,holderAddresses:[a("4"),a("4")]}),/Duplicate/);
 assert.throws(()=>normalizeIntelligenceTask({...task,extra:true}),/Invalid intelligence task/);
 await assert.rejects(executeIntelligenceReport(task,fixture({drift:true})),/supply evidence mismatch/);
 await assert.rejects(executeIntelligenceReport(task,{...fixture(),getLogs:async()=>{throw Error("RPC unavailable");}}),/RPC unavailable/);
 const out=await executeIntelligenceReport(task,fixture());
 await assert.rejects(verifyIntelligenceReport(task,{...out,result:{...out.result,registryMembershipVerified:true}},fixture()),/evidence mismatch/);
 await assert.rejects(verifyIntelligenceReport(task,{...out,paymentAuthorized:true},fixture()),/Invalid intelligence report envelope/);
 assert.throws(()=>assertPayableTask({task}),/Intelligence settlement disabled/);
});

test("persisted JSONB key ordering preserves evidence but not modified nested values",async()=>{
 const out=await executeIntelligenceReport(task,fixture());
 const reorder=v=>Array.isArray(v)?v.map(reorder):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().reverse().map(k=>[k,reorder(v[k])])):v;
 const persisted=JSON.parse(JSON.stringify(reorder(out)));
 assert.equal((await verifyIntelligenceReport(task,persisted,fixture())).state,"evidence_verified");
 persisted.result.sections.holders.result.sampleShareBps="9999";
 await assert.rejects(verifyIntelligenceReport(task,persisted,fixture()),/evidence mismatch/);
});
