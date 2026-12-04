import test from "node:test";
import assert from "node:assert/strict";
import {Interface,zeroPadValue} from "ethers";
import {SECURITY_TASK,PROXY_SLOTS,executeSecurityReport,verifySecurityReport} from "./contract-security-report.mjs";
import {executeJob} from "./worker.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
const a=c=>"0x"+c.repeat(40),zero=a("0"),word=x=>zeroPadValue(x,32);
const task={type:SECURITY_TASK,contract:a("1"),blockNumber:100};
const abi=new Interface(["function owner() view returns(address)","function paused() view returns(bool)","function implementation() view returns(address)"]);
function fixture({slots={},runtime="0x6000",owner=a("2"),paused=false,missingTarget=false}={}){
 return {getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>120,getBlock:async n=>({number:n,hash:"0x"+"a".repeat(64),timestamp:1700000000}),
 getCode:async address=>address===task.contract?runtime:missingTarget?"0x":"0x6001",
 getStorage:async(address,slot,n)=>{assert.equal(address,task.contract);assert.equal(n,100);return slots[slot]??word(zero);},
 send:async(method,[call,tag])=>{assert.equal(method,"eth_call");assert.equal(tag,"0x64");const f=abi.getFunction(call.data);const value=f.name==="owner"?owner:f.name==="paused"?paused:a("4");if(value instanceof Error)throw value;if(value===null)return "0x";return abi.encodeFunctionResult(f,[value]);}
 };
}
test("reports standard storage observations, ownership and pause state without declaring safety",async()=>{
 const out=await executeSecurityReport(task,fixture({slots:{[PROXY_SLOTS.implementation]:word(a("3")),[PROXY_SLOTS.admin]:word(a("2"))},paused:true}));
 assert.equal(out.result.implementation.address,a("3"));assert.equal(out.result.admin.address,a("2"));assert.equal(out.result.owner.value,a("2"));assert.equal(out.result.paused.value,true);
 assert.ok(out.result.signals.includes("eip1967_implementation_slot_nonzero"));assert.equal(out.result.auditStatus,"not_a_security_audit");assert.equal(out.paymentAuthorized,false);
 assert.deepEqual(await executeJob(task,fixture()),await executeSecurityReport(task,fixture()));
 assert.equal((await verifySecurityReport(task,out,fixture({slots:{[PROXY_SLOTS.implementation]:word(a("3")),[PROXY_SLOTS.admin]:word(a("2"))},paused:true}))).state,"evidence_verified");
});
test("exact minimal proxy and beacon target observations",async()=>{
 const runtime="0x363d3d373d3d3d363d73"+a("3").slice(2)+"5af43d82803e903d91602b57fd5bf3";
 const clone=await executeSecurityReport(task,fixture({runtime,missingTarget:true}));assert.equal(clone.result.minimalProxyTarget.address,a("3"));assert.ok(clone.result.signals.includes("observed_target_without_runtime_code"));
 const beacon=await executeSecurityReport(task,fixture({slots:{[PROXY_SLOTS.beacon]:word(a("3"))}}));assert.equal(beacon.result.beaconTarget.address,a("4"));
});
test("zero owner and absent or reverted getters do not establish permissions",async()=>{
 const out=await executeSecurityReport(task,fixture({owner:zero,paused:null}));assert.equal(out.result.owner.value,zero);assert.equal(out.result.paused.status,"empty_response");
 const error=Object.assign(new Error("execution reverted"),{code:"CALL_EXCEPTION"});
 assert.equal((await executeSecurityReport(task,fixture({owner:error}))).result.owner.status,"reverted");
 const throttled=Object.assign(new Error("missing revert data"),{code:"CALL_EXCEPTION",info:{error:{code:-32017,message:"Rate Limit Exceeded"}}});
 await assert.rejects(executeSecurityReport(task,fixture({owner:throttled})),e=>e===throttled);
});
test("reject malformed storage, missing code, wrong network, reorg and tampered evidence",async()=>{
 await assert.rejects(executeSecurityReport(task,{...fixture(),getStorage:async()=>"0x"}),/Invalid storage word/);
 await assert.rejects(executeSecurityReport(task,fixture({runtime:"0x"})),/Contract code unavailable/);
 await assert.rejects(executeSecurityReport(task,{...fixture(),getNetwork:async()=>({chainId:1n})}),/Wrong chain/);
 await assert.rejects(executeSecurityReport(task,{...fixture(),getBlockNumber:async()=>110}),/Insufficient confirmations/);
 let i=0;const p=fixture();p.getBlock=async n=>({number:n,hash:"0x"+(++i===1?"a":"b").repeat(64),timestamp:1700000000});await assert.rejects(executeSecurityReport(task,p),/Canonical security block changed/);
 const out=await executeSecurityReport(task,fixture());await assert.rejects(verifySecurityReport(task,{...out,result:{...out.result,auditStatus:"safe"}},fixture()),/evidence mismatch/);
 assert.throws(()=>assertPayableTask({task}),/Security research settlement disabled/);
});
