import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {researchMessage,enqueueSelfResearch,runSelfResearchOnce,listSelfResearch} from "./self-research.mjs";
const owner=Wallet.createRandom(),other=Wallet.createRandom(),address=owner.address.toLowerCase(),now=1800000000;
const env={SELF_RESEARCH_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:address};
const input={id:"12345678-1234-4123-8123-123456789abc",agentId:"1",expiresAt:now+300,task:{type:"token_supply_report",token:"0x"+"11".repeat(20),blockNumber:100}};
const signed=async b=>({...b,signature:await owner.signMessage(researchMessage(b))});
function fixture(){
 let row=null,currentOwner=owner.address,capabilities=[input.task.type],quota={total:0,own:0};const calls=[];
 const query=async(sql,args)=>{
  calls.push(sql);
  if(sql.includes("SELECT owner,capabilities"))return {rows:[{owner:address,capabilities}]};
  if(sql.includes("count(*)::int"))return {rows:[quota]};
  if(sql.startsWith("INSERT INTO nevo_robinhood.self_research_requests")){if(row)return {rowCount:0};row={id:args[0],agent_id:args[1],owner:args[2],task:JSON.parse(args[3]),deadline:String(args[4]),state:"queued"};return {rowCount:1};}
  if(sql.startsWith("SELECT id,agent_id"))return {rows:row?.state==="queued"?[{...row}]:[]};
  if(sql.includes("SET state='running'")){row.state="running";return {rowCount:1};}
  if(sql.includes("SET state='verified'")){row.state="verified";row.result=JSON.parse(args[1]);row.evidence=JSON.parse(args[2]);return {rowCount:1};}
  if(sql.includes("SET state='failed'")&&args?.length){row.state="failed";return {rowCount:1};}
  if(sql.startsWith("SELECT id,task,state"))return {rows:row?[row]:[]};
  return {rows:[],rowCount:0};
 };
 return {pool:{query,connect:async()=>({query,release(){}})},provider:{getNetwork:async()=>({chainId:4663n}),getBlockNumber:async()=>120},vault:{agents:async()=>({owner:currentOwner})},calls,transfer:()=>{currentOwner=other.address;},revoke:()=>{capabilities=[];},quota:q=>{quota=q;},row:()=>row};
}
const output={result:{type:input.task.type},digest:"test-digest",paymentAuthorized:false};
const verification={state:"evidence_verified",taskType:input.task.type,resultDigest:output.digest,paymentAuthorized:false};
const run=(f,extra={})=>runSelfResearchOnce({pool:f.pool,provider:f.provider,vault:f.vault,env,clock:()=>now,execute:async()=>output,verify:async()=>verification,...extra});
const enqueue=async f=>enqueueSelfResearch(f.pool,f.provider,f.vault,address,await signed(input),env,now);
test("signed owner request queues once and worker verifies without paid jobs or payment",async()=>{
 const f=fixture();assert.equal((await enqueue(f)).state,"queued");
 await assert.rejects(enqueue(f),/already used/);
 assert.equal(await run(f),true);assert.equal(f.row().state,"verified");
 assert.equal(await run(f),false);
 const list=await listSelfResearch(f.pool,f.provider,f.vault,address,"1",env);assert.equal(list.requests[0].evidence.resultDigest,output.digest);
 assert.ok(f.calls.every(s=>!s.includes("nevo_robinhood.jobs")&&!s.includes("payment_intents")));
});
test("pilot, quota, current owner, signature scope and selected capability enforced",async()=>{
 const f=fixture(),b=await signed(input);
 await assert.rejects(enqueueSelfResearch(f.pool,f.provider,f.vault,address,b,{},now),/pilot unavailable/);
 await assert.rejects(enqueueSelfResearch(f.pool,f.provider,f.vault,address,{...b,task:{...b.task,token:"0x"+"22".repeat(20)}},env,now),/signature required/);
 await assert.rejects(enqueueSelfResearch(f.pool,f.provider,f.vault,address,b,env,now+300),/Expired/);
 f.quota({own:3,total:3});await assert.rejects(enqueue(f),/quota exhausted/);f.quota({own:0,total:0});
 f.revoke();await assert.rejects(enqueue(f),/Select capability first/);
 f.transfer();await assert.rejects(enqueue(f),/Current owner/);
 assert.throws(()=>researchMessage({...input,task:{type:"chain_snapshot"}}),/Invalid research request/);
});
test("revocation, transfer, expired execution and verifier rejection cannot publish results",async()=>{
 for(const mode of ["revoke","transfer","expiry","verify","during"]){
  const f=fixture();await enqueue(f);
  if(mode==="revoke")f.revoke();if(mode==="transfer")f.transfer();
  let executions=0;
  await run(f,{clock:()=>mode==="expiry"?now+300:now,execute:async()=>{executions++;if(mode==="during")f.revoke();return output;},verify:async()=>mode==="verify"?{...verification,paymentAuthorized:true}:verification});
  assert.equal(f.row().state,"failed");assert.equal(f.row().result,undefined);
  if(["revoke","transfer","expiry"].includes(mode))assert.equal(executions,0);
 }
});
test("disabled worker does not claim or execute",async()=>{const f=fixture();await enqueue(f);assert.equal(await run(f,{env:{}}),false);assert.equal(f.row().state,"queued");});
