import test from "node:test";
import assert from "node:assert/strict";
import {capabilityDirectory,getCapability,normalizeCapabilityTask,assertAssignedCapability,assertCapabilitySettlement,nativeQueueTypes,executeRegisteredTask,verifyRegisteredTask} from "./capability-registry.mjs";
const env={EXTERNAL_AGENT_ACCESS_MODE:"pilot",TOKEN_RESEARCH_PILOT_ENABLED:"true",WALLET_REPORT_PILOT_ENABLED:"true"};
test("directory enumerates all fourteen unique capabilities without exposing executable functions",()=>{
 const directory=capabilityDirectory({});
 assert.equal(directory.registryVersion,1);assert.equal(directory.capabilities.length,14);
 assert.equal(new Set(directory.capabilities.map(c=>c.type)).size,14);
 assert.equal(new Set(directory.capabilities.map(c=>c.id)).size,14);
 for(const c of directory.capabilities){
  const definition=getCapability(c.type);assert.equal(typeof definition.normalize,"function");assert.equal(typeof definition.execute,"function");assert.equal(typeof definition.verify,"function");
  assert.equal(c.openBidding,c.type==="chain_snapshot");assert.equal(c.assignmentEnabled,c.type==="chain_snapshot");
  assert.equal(typeof c.execute,"undefined");assert.equal(typeof c.verify,"undefined");assert.equal(typeof c.pilotFlag,"undefined");
 }
});
test("pilot gates and settlement default deny remain separate",()=>{
 assert.deepEqual(nativeQueueTypes({}),["chain_snapshot"]);
 assert.deepEqual(nativeQueueTypes(env),["chain_snapshot","token_supply_report","wallet_balance_report"]);
 assert.deepEqual(nativeQueueTypes({...env,EXTERNAL_AGENT_ACCESS_MODE:"public"}),["chain_snapshot"]);
 assert.deepEqual(nativeQueueTypes({...env,TOKEN_RESEARCH_PILOT_ENABLED:"false"}),["chain_snapshot","wallet_balance_report"]);
 for(const c of capabilityDirectory(env).capabilities.filter(c=>c.development)){
  assert.equal(c.assignmentEnabled,false);assert.equal(c.settlement,"disabled");
  assert.throws(()=>assertAssignedCapability({type:c.type}),/Invalid job/);
  assert.throws(()=>assertCapabilitySettlement({type:c.type}),/settlement disabled/);
 }
 assert.doesNotThrow(()=>assertCapabilitySettlement({type:"chain_snapshot"}));
 assert.doesNotThrow(()=>assertCapabilitySettlement({type:"wallet_balance_report"}));
 assert.throws(()=>assertCapabilitySettlement({type:"token_supply_report"}),/Token research settlement disabled/);
 for(const t of [null,{}, {type:"constructor"},{type:"transfer"}])assert.throws(()=>assertCapabilitySettlement(t),/Unsupported settlement task/);
 assert.throws(()=>normalizeCapabilityTask({type:"chain_snapshot",extra:1}),/Invalid snapshot task/);
});
test("snapshot verifies its original block rather than latest block",async()=>{
 const h="0x"+"a".repeat(64),task={type:"chain_snapshot"};
 const p={getNetwork:async()=>({chainId:99901n}),getBlock:async n=>({number:n==="latest"?100:n,hash:h,timestamp:1000})};
 const out=await executeRegisteredTask(task,p);
 assert.equal((await verifyRegisteredTask(task,out,{...p,getBlock:async n=>{assert.equal(n,100);return {number:n,hash:h,timestamp:1000};}})).state,"evidence_verified");
 await assert.rejects(verifyRegisteredTask(task,out,{...p,getBlock:async n=>({number:n,hash:"0x"+"b".repeat(64),timestamp:1000})}),/Canonical snapshot mismatch/);
 await assert.rejects(verifyRegisteredTask(task,{...out,paymentAuthorized:true},p),/Invalid snapshot evidence/);
});
test("engine-only execution is not assignment admission and verifies generated artifacts",async()=>{
 const task={type:"abi_codec_development",functions:[{name:"totalSupply",inputs:[],outputs:["uint256"],mutability:"view"}]};
 const out=await executeRegisteredTask(task);
 assert.equal((await verifyRegisteredTask(task,out)).state,"evidence_verified");
 assert.deepEqual(assertAssignedCapability(task),task);assert.equal(getCapability(task.type).settlement,"disabled");
});
