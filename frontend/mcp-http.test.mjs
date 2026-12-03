import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {fileURLToPath} from "node:url";
const A="Bearer nevo_"+"a".repeat(64),B="Bearer nevo_"+"b".repeat(64);
test("MCP HTTP transport authenticates each request and isolates agent responses",{timeout:20000},async t=>{
 const seen=[];let revoke=false;
 const upstream=http.createServer((req,res)=>{
  seen.push({path:req.url,credential:req.headers.authorization});
  const a=req.headers.authorization;
  if(req.url!=="/external/context"||![A,B].includes(a)||(revoke&&a===A)){res.writeHead(401);return res.end("{}");}
  res.writeHead(200,{"Content-Type":"application/json"});
  res.end(JSON.stringify({agentId:a===A?"1":"2",scope:"read_only",cases:[],jobs:[],inferenceProvided:false}));
 });
 await new Promise(resolve=>upstream.listen(0,"127.0.0.1",resolve));
 t.after(()=>{upstream.closeAllConnections();upstream.close();});
 const child=spawn(process.execPath,[fileURLToPath(new URL("./serve.mjs",import.meta.url))],{env:{...process.env,PORT:"0",ENGINE_INTERNAL_URL:"http://127.0.0.1:"+upstream.address().port,ENGINE_API_TOKEN:"internal-test-token",EXTERNAL_MCP_ENABLED:"true",EXTERNAL_MCP_ALLOWED_ORIGIN:"https://allowed.example"},stdio:["ignore","pipe","pipe"]});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 const port=await new Promise((resolve,reject)=>{
  let output="";const timer=setTimeout(()=>reject(Error("Server startup timed out")),5000);
  child.once("error",e=>{clearTimeout(timer);reject(e);});
  child.once("exit",()=>{clearTimeout(timer);reject(Error("Server exited"));});
  child.stdout.on("data",chunk=>{output+=chunk;const m=/NEVOCOPS frontend listening (\d+)/.exec(output);if(m){clearTimeout(timer);resolve(m[1]);}});
 });
 const url="http://127.0.0.1:"+port+"/mcp";
 const call=(credential,body,extra={})=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json",...(credential?{Authorization:credential}:{}),...extra},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 const message={jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"get_agent_context"}};
 assert.equal((await call(null,message)).status,401);
 assert.equal((await call("Bearer internal-test-token",message)).status,401);
 assert.equal((await call(A,message,{Origin:"https://untrusted.example"})).status,403);
 assert.equal(seen.length,0);
 for(const [credential,agentId] of [[A,"1"],[B,"2"],[A,"1"]]){
  const res=await call(credential,message);
  assert.equal(res.status,200);assert.equal(res.headers.get("cache-control"),"no-store");
  assert.equal(JSON.parse((await res.json()).result.content[0].text).agentId,agentId);
 }
 assert.equal((await call(A,{jsonrpc:"2.0",method:"notifications/initialized"})).status,202);
 revoke=true;
 assert.equal((await call(A,message)).status,401);
 assert.deepEqual(seen.map(x=>x.credential),[A,B,A,A,A]);
 assert.ok(seen.every(x=>x.path==="/external/context"));
});
