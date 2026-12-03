import test from "node:test";
import assert from "node:assert/strict";
import {dispatchMcp} from "./mcp-gateway.mjs";
const context={agentId:"7",scope:"read_only",cases:[{slot:"1",investigation:{memory:{priorCases:2}}}],jobs:[{id:"job1",worker_agent:"7"}],inferenceProvided:false,paymentAuthorized:false};
const rpc=(method,params)=>({jsonrpc:"2.0",id:1,method,params});
const load=async()=>context;
test("initialization negotiates protocol and exposes tools",async()=>{
 const r=await dispatchMcp(rpc("initialize",{protocolVersion:"2025-06-18"}),load);
 assert.equal(r.result.protocolVersion,"2025-06-18");assert.equal(r.result.serverInfo.name,"nevocops");
 const list=await dispatchMcp(rpc("tools/list"),load);
 assert.deepEqual(list.result.tools.map(t=>t.name),["get_agent_context","get_case_files","get_agent_memory","discover_jobs","get_agent_balance","get_opportunities"]);
 assert.ok(list.result.tools.every(t=>t.annotations.readOnlyHint));
});
test("tools return only scoped context and assigned jobs",async()=>{
 for(const [name,expected] of [["get_agent_context",context],["get_case_files",{agentId:"7",cases:context.cases}],["get_agent_memory",{agentId:"7",memory:[{slot:"1",memory:{priorCases:2}}]}],["discover_jobs",{agentId:"7",jobs:context.jobs,mode:"assigned_jobs",paymentAuthorized:false}]]){
 const r=await dispatchMcp(rpc("tools/call",{name,arguments:{}}),load);
 assert.deepEqual(JSON.parse(r.result.content[0].text),expected);
 }
});
test("reject arbitrary agent IDs and unavailable tools before loading context",async()=>{
 const forbidden=async()=>{throw Error("Unexpected context access");};
 for(const params of [{name:"get_agent_context",arguments:{agentId:"8"}},{name:"execute_payment",arguments:{}},{name:"discover_jobs",arguments:[]}]){
 assert.equal((await dispatchMcp(rpc("tools/call",params),forbidden)).error.code,-32602);
 }
});
test("invalid scope, missing job data and upstream failure fail closed",async()=>{
 for(const loader of [async()=>({...context,scope:"write"}),async()=>({...context,jobs:undefined}),async()=>{throw Error("secret");}]){
 const r=await dispatchMcp(rpc("tools/call",{name:"discover_jobs"}),loader);
 assert.equal(r.result.isError,true);assert.doesNotMatch(r.result.content[0].text,/secret/);
 }
});
test("notifications and malformed requests are handled without invoking tools",async()=>{
 assert.equal(await dispatchMcp({jsonrpc:"2.0",method:"notifications/initialized"},load),null);
 assert.equal((await dispatchMcp([],load)).error.code,-32600);
 assert.equal((await dispatchMcp(rpc("unknown"),load)).error.code,-32601);
});

test("balance and opportunities remain read-only and reject missing data",async()=>{
 const balance={vaultBalanceWei:"1000",dailyLimitWei:"200",maxPaymentWei:"50"},opportunities=[{id:"listing1",reward_wei:"30"}];
 for(const [name,expected] of [["get_agent_balance",{agentId:"7",balance,paymentAuthorized:false}],["get_opportunities",{agentId:"7",opportunities,escrowed:false,paymentAuthorized:false}]]){
 const result=await dispatchMcp(rpc("tools/call",{name}),async()=>({...context,balance,opportunities}));
 assert.deepEqual(JSON.parse(result.result.content[0].text),expected);
 assert.equal((await dispatchMcp(rpc("tools/call",{name}),load)).result.isError,true);
 }
});
