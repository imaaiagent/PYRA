import test from "node:test";
import assert from "node:assert/strict";
import {reserveInference,resolveInference} from "./inference-ledger.mjs";
const requestId="12345678-1234-1234-1234-123456789abc";
const request={agentId:"1",requestId,slot:2,maxCostWei:"100"};
function fixture({available="500",limit="300",used="0",prior=null,row=null}={}){
 const calls=[];
 const client={async query(sql,args){calls.push({sql,args});
 if(sql.includes("FROM nevo_engine.inference_accounts"))return {rows:[{available_wei:available,daily_limit_wei:limit}]};
 if(sql.includes("case_slot=$2"))return {rows:prior?[prior]:[]};
 if(sql.includes("AS used"))return {rows:[{used}]};
 if(sql.includes("request_id=$2 FOR UPDATE"))return {rows:row?[row]:[]};
 return {rows:[]};
 },release(){calls.push({sql:"RELEASE"});}};
 return {pool:{connect:async()=>client},calls};
}
test("reserve deducts balance within a locked transaction",async()=>{
 const f=fixture();assert.deepEqual(await reserveInference(f.pool,request),{requestId,state:"reserved",created:true});
 assert.ok(f.calls.some(x=>x.sql.includes("FOR UPDATE")));
 assert.ok(f.calls.some(x=>x.sql.includes("available_wei-$2")&&x.args[1]==="100"));
 assert.equal(f.calls.at(-2).sql,"COMMIT");
});
test("insufficient balance and daily limits roll back",async()=>{
 for(const options of [{available:"99"},{used:"201"}]){
 const f=fixture(options);await assert.rejects(reserveInference(f.pool,request),/Insufficient|Daily/);
 assert.ok(f.calls.some(x=>x.sql==="ROLLBACK"));assert.ok(!f.calls.some(x=>x.sql.startsWith("INSERT")));
 }
});
test("reservation retry is idempotent and rejects conflicting case request",async()=>{
 const f=fixture({prior:{request_id:requestId,reserved_wei:"100",state:"reserved"}});
 assert.equal((await reserveInference(f.pool,request)).created,false);
 assert.ok(!f.calls.some(x=>x.sql.startsWith("UPDATE")));
 await assert.rejects(reserveInference(f.pool,{...request,maxCostWei:"101"}),/already reserved/);
});
const settlement={agentId:"1",requestId,state:"settled",actualCostWei:"40",inputTokens:20,outputTokens:10};
test("settlement returns unused reservation exactly once",async()=>{
 const f=fixture({row:{state:"reserved",reserved_wei:"100"}});
 assert.equal((await resolveInference(f.pool,settlement)).refundWei,"60");
 assert.ok(f.calls.some(x=>x.sql.includes("available_wei+$2")&&x.args[1]==="60"));
 const retry=fixture({row:{state:"settled",reserved_wei:"100",actual_wei:"40",input_tokens:"20",output_tokens:"10"}});
 assert.equal((await resolveInference(retry.pool,settlement)).changed,false);
 assert.ok(!retry.calls.some(x=>x.sql.startsWith("UPDATE")));
 await assert.rejects(resolveInference(retry.pool,{...settlement,actualCostWei:"41"}),/mismatch/);
});
test("uncertain charge holds funds and excess charge is rejected",async()=>{
 const f=fixture({row:{state:"reserved",reserved_wei:"100"}});
 assert.equal((await resolveInference(f.pool,{agentId:"1",requestId,state:"uncertain"})).refundWei,"0");
 assert.ok(!f.calls.some(x=>x.sql.includes("available_wei+$2")));
 await assert.rejects(resolveInference(f.pool,{...settlement,actualCostWei:"101"}),/exceeds reservation/);
});
test("confirmed no-charge release refunds reservation and is idempotent",async()=>{
 const f=fixture({row:{state:"uncertain",reserved_wei:"100"}});
 assert.equal((await resolveInference(f.pool,{agentId:"1",requestId,state:"released"})).refundWei,"100");
 const retry=fixture({row:{state:"released",reserved_wei:"100"}});
 assert.equal((await resolveInference(retry.pool,{agentId:"1",requestId,state:"released"})).changed,false);
 await assert.rejects(resolveInference(retry.pool,settlement),/already resolved/);
});
test("invalid request rejected before transaction",async()=>{
 await assert.rejects(reserveInference({}, {...request,maxCostWei:"0"}),/Invalid amount/);
 await assert.rejects(resolveInference({}, {...settlement,inputTokens:-1}),/Invalid token usage/);
});
