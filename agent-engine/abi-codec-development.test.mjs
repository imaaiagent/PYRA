import test from "node:test";
import assert from "node:assert/strict";
import {Interface,id} from "ethers";
import {DEVELOPMENT_TASK,normalizeDevelopmentTask,executeDevelopmentTask,verifyDevelopmentTask} from "./abi-codec-development.mjs";
import {executeJob} from "./worker.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
const task={type:DEVELOPMENT_TASK,functions:[
 {name:"totalSupply",inputs:[],outputs:["uint256"],mutability:"view"},
 {name:"balanceOf",inputs:["address"],outputs:["uint256"],mutability:"view"},
 {name:"inspect",inputs:["uint8","int256","bool","bytes32","string"],outputs:["address","bool","string"],mutability:"pure"}
]};
const jsonValues=values=>Array.from(values,v=>typeof v==="bigint"?String(v):typeof v==="string"&&/^0x[0-9a-f]{40}$/i.test(v)?v.toLowerCase():v);
test("generated module is usable and all acceptance vectors match",async()=>{
 const out=await executeDevelopmentTask(task),r=out.result;
 assert.equal(r.acceptance.functionCount,3);assert.equal(r.acceptance.vectorCount,6);
 assert.equal(r.selectors[r.signatures.indexOf("balanceOf(address)")],"0x70a08231");
 assert.equal(r.selectors[r.signatures.indexOf("totalSupply()")],"0x18160ddd");
 // Execute only our own deterministic generator output, never submitted source.
 const module=await import("data:text/javascript;base64,"+Buffer.from(r.artifact.source).toString("base64"));
 const codec=module.createCodec(Interface);
 for(const v of r.vectors){
  assert.equal(codec.encode(v.signature,v.args),v.calldata);
  assert.deepEqual(jsonValues(codec.decode(v.signature,v.returnData)),v.returns);
  assert.equal(v.calldata.slice(0,10),id(v.signature).slice(0,10));
 }
 assert.throws(()=>codec.encode("transfer(address,uint256)",[]),/Unsupported signature/);
 assert.equal(out.paymentAuthorized,false);
 assert.deepEqual(await executeJob(task),out);
 assert.equal((await verifyDevelopmentTask(task,out)).state,"evidence_verified");
});
test("deterministic ordering and overloaded signatures",async()=>{
 const reverse={...task,functions:[...task.functions].reverse()};
 assert.deepEqual(await executeDevelopmentTask(reverse),await executeDevelopmentTask(task));
 const r=(await executeDevelopmentTask({type:DEVELOPMENT_TASK,functions:[{name:"f",inputs:["uint8"],outputs:["bool"],mutability:"pure"},{name:"f",inputs:["uint256"],outputs:["bool"],mutability:"pure"}]})).result;
 assert.notEqual(r.selectors[0],r.selectors[1]);
});
test("reject arbitrary code, writes, unsupported types, duplicates and collisions",async()=>{
 const f=task.functions[0];
 for(const patch of [{name:"f(); evil()"},{mutability:"payable"},{inputs:["tuple"]},{outputs:[]},{extra:true}])assert.throws(()=>normalizeDevelopmentTask({...task,functions:[{...f,...patch}]}));
 assert.throws(()=>normalizeDevelopmentTask({...task,functions:[f,f]}),/Duplicate/);
 // Known collision: burn(uint256) / collate_propagate_storage(bytes16)
 // bytes16 is deliberately outside the supported type set.
 assert.throws(()=>normalizeDevelopmentTask({...task,functions:[{...f,inputs:["bytes16"]}]}),/Unsupported/);
});
test("tampered artifact or vector and payment authorization rejected",async()=>{
 const out=await executeDevelopmentTask(task);
 await assert.rejects(verifyDevelopmentTask(task,{...out,result:{...out.result,artifact:{...out.result.artifact,source:"export const fake=1"}}}),/evidence mismatch/);
 await assert.rejects(verifyDevelopmentTask(task,{...out,paymentAuthorized:true}),/Invalid development envelope/);
 assert.throws(()=>assertPayableTask({task}),/Development settlement disabled/);
});
