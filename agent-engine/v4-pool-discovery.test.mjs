import test from "node:test";
import assert from "node:assert/strict";
import {AbiCoder,Interface,keccak256,zeroPadValue} from "ethers";
import {V4_MANAGER} from "./v4-pool-report.mjs";
import {V4_INITIALIZE_TOPIC,decodeV4Initialization,discoverV4Pools} from "./v4-pool-discovery.mjs";
const a=c=>"0x"+c.repeat(40),h=c=>"0x"+c.repeat(64);
const abi=new Interface(["event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)"]);
const key={currency0:a("0"),currency1:a("2"),fee:8388608,tickSpacing:200,hooks:a("3")};
const id=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],Object.values(key)));
const encoded=abi.encodeEventLog("Initialize",[id,...Object.values(key),2n**96n,0]);
const log={address:V4_MANAGER,removed:false,blockNumber:105,blockHash:h("a"),transactionHash:h("b"),index:1,...encoded};
const scope={token:key.currency1,fromBlock:100,toBlock:120};
function fixture(logs=[log]){
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>140,getCode:async()=>"0x6000",getBlock:async n=>({number:n,hash:h("a")}),getLogs:async filter=>{
  assert.equal(filter.address,V4_MANAGER);assert.equal(filter.topics[0],V4_INITIALIZE_TOPIC);
  return logs.filter(l=>l.blockNumber>=filter.fromBlock&&l.blockNumber<=filter.toBlock&&filter.topics.every((t,i)=>t===null||t.toLowerCase()===l.topics[i].toLowerCase()));
 }};
}
test("recover complete pool key from both indexed currency positions",async()=>{
 for(const token of [key.currency0,key.currency1]){
  const c=decodeV4Initialization(log,token,120);
  assert.equal(c.task.poolId,id);assert.equal(c.task.token,token);assert.equal(c.task.blockNumber,120);assert.equal(c.task.fee,key.fee);
 }
 const out=await discoverV4Pools(scope,fixture());
 assert.equal(out.pools.length,1);assert.equal(out.pools[0].task.poolId,id);assert.equal(out.registryMembershipVerified,false);assert.equal(out.paymentAuthorized,false);
 const reverseKey={currency0:a("2"),currency1:a("4"),fee:20000,tickSpacing:200,hooks:a("3")};
 const reverseId=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],Object.values(reverseKey)));
 const reverseLog={...log,index:2,...abi.encodeEventLog("Initialize",[reverseId,...Object.values(reverseKey),2n**96n,0])};
 const both=await discoverV4Pools(scope,fixture([log,reverseLog]));
 assert.equal(both.pools.length,2);
});
test("hook candidate filter never certifies registry membership",async()=>{
 assert.equal((await discoverV4Pools(scope,fixture(),{hooks:[key.hooks]})).pools.length,1);
 assert.equal((await discoverV4Pools(scope,fixture(),{hooks:[a("4")]})).pools.length,0);
});
test("reject forged IDs, removed logs, wrong emitter, malformed event and unrelated token",()=>{
 for(const invalid of [{...log,removed:true},{...log,address:a("4")},{...log,topics:[log.topics[0],h("f"),...log.topics.slice(2)]},{...log,data:log.data+"00"}])assert.throws(()=>decodeV4Initialization(invalid,scope.token,120));
 assert.throws(()=>decodeV4Initialization(log,a("4"),120));
});
test("reject incorrect chain, missing code, unconfirmed or excessive range and reorged log",async()=>{
 const p=fixture();
 await assert.rejects(discoverV4Pools({...scope,toBlock:2200},p),/Invalid V4 discovery scope/);
 await assert.rejects(discoverV4Pools({...scope,token:a("0")},p),/Invalid V4 discovery scope/);
 await assert.rejects(discoverV4Pools(scope,{...p,getNetwork:async()=>({chainId:1n})}),/Wrong chain/);
 await assert.rejects(discoverV4Pools(scope,{...p,getBlockNumber:async()=>130}),/Insufficient confirmations/);
 await assert.rejects(discoverV4Pools(scope,{...p,getCode:async()=>"0x"}),/PoolManager code unavailable/);
 await assert.rejects(discoverV4Pools(scope,fixture([{...log,blockHash:h("f")}])),/Noncanonical initialization block/);
 let calls=0;await assert.rejects(discoverV4Pools(scope,{...p,getBlock:async n=>({number:n,hash:n===120&&++calls>1?h("f"):h("a")})}),/Canonical discovery block changed/);
});
test("bounded chunks, no fake success on RPC error, empty result is scoped",async()=>{
 const p=fixture([]),calls=[];const get=p.getLogs;p.getLogs=async f=>{calls.push(f);return get(f);};
 const out=await discoverV4Pools({...scope,toBlock:600}, {...p,getBlockNumber:async()=>620});
 assert.equal(calls.length,6);assert.ok(calls.every(f=>f.toBlock-f.fromBlock+1<=250));assert.deepEqual(out.pools,[]);
 await assert.rejects(discoverV4Pools(scope,{...fixture(),getLogs:async()=>{throw Error("RPC unavailable");}}),/RPC unavailable/);
});
