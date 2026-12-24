import {Wallet} from "ethers";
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
 const child=spawn(process.execPath,[fileURLToPath(new URL("./serve.mjs",import.meta.url))],{env:{...process.env,PORT:"0",ENGINE_INTERNAL_URL:"http://127.0.0.1:"+upstream.address().port,ENGINE_API_TOKEN:"internal-test-token",NEVOCOPS_PUBLIC_PREVIEW:"false",EXTERNAL_MCP_ENABLED:"true",EXTERNAL_MCP_ALLOWED_ORIGIN:"https://allowed.example"},stdio:["ignore","pipe","pipe"]});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 const port=await new Promise((resolve,reject)=>{
  let output="";const timer=setTimeout(()=>reject(Error("Server startup timed out")),5000);
  child.once("error",e=>{clearTimeout(timer);reject(e);});
  child.once("exit",()=>{clearTimeout(timer);reject(Error("Server exited"));});
  child.stdout.on("data",chunk=>{output+=chunk;const m=/VERION frontend listening (\d+)/.exec(output);if(m){clearTimeout(timer);resolve(m[1]);}});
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

test("public preview only forwards explicitly permitted read requests and blocks MCP and payment mutations",{timeout:20000},async t=>{
 const seen=[];
 const upstream=http.createServer((req,res)=>{seen.push({path:req.url,method:req.method,credential:req.headers.authorization});res.writeHead(200,{"Content-Type":"application/json"});res.end("{}");});
 await new Promise(resolve=>upstream.listen(0,"127.0.0.1",resolve));t.after(()=>{upstream.closeAllConnections();upstream.close();});
 const child=spawn(process.execPath,[fileURLToPath(new URL("./serve.mjs",import.meta.url))],{env:{...process.env,PORT:"0",ENGINE_INTERNAL_URL:"http://127.0.0.1:"+upstream.address().port,ENGINE_API_TOKEN:"internal-test-token",NEVOCOPS_PUBLIC_PREVIEW:"true",MARKET_PILOT_ENABLED:"false",EXTERNAL_MCP_ENABLED:"true"},stdio:["ignore","pipe","pipe"]});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 const port=await new Promise((resolve,reject)=>{let output="";const timer=setTimeout(()=>reject(Error("Server startup timed out")),5000);child.once("error",e=>{clearTimeout(timer);reject(e);});child.once("exit",()=>{clearTimeout(timer);reject(Error("Server exited"));});child.stdout.on("data",chunk=>{output+=chunk;const m=/VERION frontend listening (\d+)/.exec(output);if(m){clearTimeout(timer);resolve(m[1]);}});});
 const call=(path,method="GET")=>fetch("http://127.0.0.1:"+port+path,{method,signal:AbortSignal.timeout(5000),...(method==="POST"?{headers:{"Content-Type":"application/json"},body:"{}"}:{})});
 assert.deepEqual(await(await call("/api/access-mode")).json(),{mode:"public_preview"});
 for(const path of ["/mcp","/api/external/autonomy/quotas","/api/market/list","/api/open-listings","/api/economy","/api/live-jobs/83d1c367-0334-4110-927c-67c1a5df6551/approve"])assert.equal((await call(path,"POST")).status,403);
 for(const path of ["/api/runtime","/api/external/context","/api/live-jobs/83d1c367-0334-4110-927c-67c1a5df6551"])assert.equal((await call(path)).status,403);
 assert.equal((await call("/api/runtime/configure","POST")).status,401);
 assert.equal((await call("/api/settlement/configure","POST")).status,401);
 assert.deepEqual(await(await call("/api/market/pilot")).json(),{enabled:false});
 assert.equal(seen.length,0);
 for(const path of ["/api/economy","/api/job-history","/api/agents","/api/open-listings","/api/job-capabilities"])assert.equal((await call(path)).status,200);
 assert.deepEqual(seen.map(x=>x.path),["/economy","/job-history","/agents","/open-listings","/job-capabilities"]);assert.ok(seen.every(x=>x.method==="GET"&&x.credential==="Bearer internal-test-token"));
});

test("wallet login is signed, one-use, owner-scoped and revoked on logout",{timeout:20000},async t=>{
 const a=Wallet.createRandom(),b=Wallet.createRandom(),seen=[];
 const upstream=http.createServer((req,res)=>{const owner=req.headers["x-nevo-owner"];seen.push({path:req.url,owner});res.setHeader("Content-Type","application/json");if(req.headers.authorization!=="Bearer internal-test-token"){res.writeHead(401);return res.end("{}");}if(["/my-agents/2","/my-agents/2/runtime-observation"].includes(req.url)&&owner===a.address.toLowerCase()){res.writeHead(404);return res.end("{}");}res.end(JSON.stringify({owner,agents:[{id:owner===a.address.toLowerCase()?"1":"2",owner}]}));});
 await new Promise(resolve=>upstream.listen(0,"127.0.0.1",resolve));t.after(()=>{upstream.closeAllConnections();upstream.close();});
 const child=spawn(process.execPath,[fileURLToPath(new URL("./serve.mjs",import.meta.url))],{env:{...process.env,PORT:"0",ENGINE_INTERNAL_URL:"http://127.0.0.1:"+upstream.address().port,ENGINE_API_TOKEN:"internal-test-token",NEVOCOPS_PUBLIC_PREVIEW:"false"},stdio:["ignore","pipe","pipe"]});t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 const port=await new Promise((resolve,reject)=>{let output="";const timer=setTimeout(()=>reject(Error("Server startup timed out")),5000);child.once("exit",()=>{clearTimeout(timer);reject(Error("Server exited"));});child.stdout.on("data",chunk=>{output+=chunk;const m=/VERION frontend listening (\d+)/.exec(output);if(m){clearTimeout(timer);resolve(m[1]);}});});
 const base="http://127.0.0.1:"+port;
 const call=(path,{body,cookie,headers={}}={})=>fetch(base+path,{signal:AbortSignal.timeout(5000),headers:{...headers,...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{"Content-Type":"application/json"})},...(body===undefined?{}:{method:"POST",body:JSON.stringify(body)})});
 for(const path of ["/api/my-agents","/api/my-agents/1","/api/my-agents/1/runtime-observation","/api/runtime","/api/runtime/cases/1","/api/runtime/inference/1","/api/decision-history"])assert.equal((await call(path,{headers:{"X-Nevo-Owner":a.address}})).status,401);
 assert.equal(seen.length,0);
 const challenge=async wallet=>(await (await call("/api/auth/challenge",{body:{address:wallet.address}})).json());
 const wrong=await challenge(a);assert.equal((await call("/api/auth/verify",{body:{nonce:wrong.nonce,signature:await b.signMessage(wrong.message)}})).status,401);
 const sign=async wallet=>{const c=await challenge(wallet),body={nonce:c.nonce,signature:await wallet.signMessage(c.message)};const r=await call("/api/auth/verify",{body});assert.equal(r.status,200);assert.equal((await r.json()).address,wallet.address.toLowerCase());const cookie=r.headers.get("set-cookie");assert.match(cookie,/HttpOnly; Secure; SameSite=Strict/);assert.equal((await call("/api/auth/verify",{body})).status,401);return cookie.split(";")[0];};
 const ca=await sign(a),cb=await sign(b);
 assert.equal((await call("/api/auth/session",{cookie:ca}).then(r=>r.json())).address,a.address.toLowerCase());
 for(const [wallet,cookie,id] of [[a,ca,"1"],[b,cb,"2"],[a,ca,"1"]]){const res=await call("/api/my-agents",{cookie,headers:{"X-Nevo-Owner":b.address}});assert.equal(res.status,200);assert.equal(res.headers.get("cache-control"),"no-store");assert.equal((await res.json()).agents[0].id,id);assert.equal(seen.at(-1).owner,wallet.address.toLowerCase());}
 assert.equal((await call("/api/my-agents/2",{cookie:ca})).status,404);
 const observation=await call("/api/my-agents/1/runtime-observation",{cookie:ca,headers:{"X-Nevo-Owner":b.address}});assert.equal(observation.status,200);assert.equal(observation.headers.get("cache-control"),"no-store");assert.deepEqual(seen.at(-1),{path:"/my-agents/1/runtime-observation",owner:a.address.toLowerCase()});
 assert.equal((await call("/api/my-agents/2/runtime-observation",{cookie:ca})).status,404);
 const beforeObservationPost=seen.length;assert.equal((await call("/api/my-agents/1/runtime-observation",{cookie:ca,body:{}})).status,405);assert.equal(seen.length,beforeObservationPost);
 assert.equal((await call("/api/auth/logout",{cookie:ca,body:{}})).status,200);assert.equal((await call("/api/my-agents",{cookie:ca})).status,401);
 assert.equal((await call("/api/my-agents",{cookie:cb})).status,200);
 assert.equal((await call("/api/auth/challenge",{body:{address:a.address},headers:{Origin:"https://untrusted.example"}})).status,403);
});

test("enabled marketplace pilot rejects unauthenticated writes and preserves payment restrictions",{timeout:20000},async t=>{
 const seen=[];
 const upstream=http.createServer((req,res)=>{seen.push({path:req.url,method:req.method,credential:req.headers.authorization});res.writeHead(200,{"Content-Type":"application/json"});res.end("{}");});
 await new Promise(resolve=>upstream.listen(0,"127.0.0.1",resolve));t.after(()=>{upstream.closeAllConnections();upstream.close();});
 const child=spawn(process.execPath,[fileURLToPath(new URL("./serve.mjs",import.meta.url))],{env:{...process.env,PORT:"0",ENGINE_INTERNAL_URL:"http://127.0.0.1:"+upstream.address().port,ENGINE_API_TOKEN:"internal-test-token",NEVOCOPS_PUBLIC_PREVIEW:"true",MARKET_PILOT_ENABLED:"true",EXTERNAL_MCP_ENABLED:"true"},stdio:["ignore","pipe","pipe"]});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 const port=await new Promise((resolve,reject)=>{let output="";const timer=setTimeout(()=>reject(Error("Server startup timed out")),5000);child.once("error",e=>{clearTimeout(timer);reject(e);});child.once("exit",()=>{clearTimeout(timer);reject(Error("Server exited"));});child.stdout.on("data",chunk=>{output+=chunk;const m=/VERION frontend listening (\d+)/.exec(output);if(m){clearTimeout(timer);resolve(m[1]);}});});
 const call=(path,method="GET")=>fetch("http://127.0.0.1:"+port+path,{method,signal:AbortSignal.timeout(5000),...(method==="POST"?{headers:{"Content-Type":"application/json"},body:"{}"}:{})});
 assert.deepEqual(await(await call("/api/access-mode")).json(),{mode:"public_preview"});
 for(const path of ["/mcp","/api/external/autonomy/quotas","/api/open-listings","/api/economy","/api/live-jobs/83d1c367-0334-4110-927c-67c1a5df6551/approve"])assert.equal((await call(path,"POST")).status,403);
 for(const path of ["/api/runtime","/api/external/context","/api/live-jobs/83d1c367-0334-4110-927c-67c1a5df6551"])assert.equal((await call(path)).status,403);
 assert.equal((await call("/api/runtime/configure","POST")).status,401);
 assert.equal((await call("/api/settlement/configure","POST")).status,401);
 for(const action of ["list","bid","match","rank"])assert.equal((await call("/api/market/"+action,"POST")).status,401);
 assert.deepEqual(await(await call("/api/market/pilot")).json(),{enabled:false});
 assert.equal(seen.length,0);
 for(const path of ["/api/economy","/api/job-history","/api/agents","/api/open-listings","/api/job-capabilities"])assert.equal((await call(path)).status,200);
 assert.deepEqual(seen.map(x=>x.path),["/economy","/job-history","/agents","/open-listings","/job-capabilities"]);assert.ok(seen.every(x=>x.method==="GET"&&x.credential==="Bearer internal-test-token"));
});


test("settlement consent pilot forwards only authenticated owner session and never trusts spoofed owner header",{timeout:20000},async t=>{
 const owner=Wallet.createRandom(),other=Wallet.createRandom(),seen=[];
 const upstream=http.createServer((req,res)=>{seen.push({path:req.url,owner:req.headers["x-nevo-owner"],auth:req.headers.authorization});res.setHeader("Content-Type","application/json");res.end(JSON.stringify({paymentExecuted:false}));});
 await new Promise(resolve=>upstream.listen(0,"127.0.0.1",resolve));t.after(()=>{upstream.closeAllConnections();upstream.close();});
 const child=spawn(process.execPath,[fileURLToPath(new URL("./serve.mjs",import.meta.url))],{env:{...process.env,PORT:"0",ENGINE_INTERNAL_URL:"http://127.0.0.1:"+upstream.address().port,ENGINE_API_TOKEN:"internal-test-token",NEVOCOPS_PUBLIC_PREVIEW:"true",SETTLEMENT_CONSENT_PILOT_ENABLED:"true",RUNTIME_OBSERVATION_PILOT_ENABLED:"true",RUNTIME_OBSERVATION_PILOT_OWNER:owner.address,RUNTIME_OBSERVATION_PILOT_AGENT_ID:"2"},stdio:["ignore","pipe","pipe"]});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
 const port=await new Promise((resolve,reject)=>{let output="";const timer=setTimeout(()=>reject(Error("Server startup timed out")),5000);child.once("exit",()=>{clearTimeout(timer);reject(Error("Server exited"));});child.stdout.on("data",chunk=>{output+=chunk;const m=/VERION frontend listening (\d+)/.exec(output);if(m){clearTimeout(timer);resolve(m[1]);}});});
 const call=(path,body,cookie)=>fetch("http://127.0.0.1:"+port+path,{method:"POST",headers:{"Content-Type":"application/json","X-Nevo-Owner":other.address,...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 assert.equal((await call("/api/settlement/configure",{enabled:true})).status,401);assert.equal(seen.length,0);
 const c=await(await call("/api/auth/challenge",{address:owner.address})).json();const login=await call("/api/auth/verify",{nonce:c.nonce,signature:await owner.signMessage(c.message)});assert.equal(login.status,200);const cookie=login.headers.get("set-cookie").split(";")[0];
 assert.equal((await call("/api/settlement/configure",{},cookie)).status,400);assert.equal(seen.length,0);
 assert.equal((await call("/api/settlement/configure",{enabled:true},cookie)).status,200);assert.deepEqual(seen,[{path:"/settlement/configure",owner:owner.address.toLowerCase(),auth:"Bearer internal-test-token"}]);
 assert.equal((await call("/api/live-jobs/83d1c367-0334-4110-927c-67c1a5df6551/approve",{},cookie)).status,403);assert.equal(seen.length,1);
 const status=async(agent,session)=>await(await fetch("http://127.0.0.1:"+port+"/api/runtime/observation-pilot?agent="+agent,{headers:session?{Cookie:session}:{}})).json();
 assert.deepEqual(await status("2",cookie),{enabled:true});assert.deepEqual(await status("3",cookie),{enabled:false});assert.deepEqual(await status("2"),{enabled:false});
 assert.equal((await call("/api/runtime/configure",{enabled:true,agentId:"3",profile:"observer"},cookie)).status,403);
 assert.equal((await call("/api/runtime/configure",{enabled:true,agentId:"2",profile:"analyst"},cookie)).status,403);
 assert.equal((await call("/api/runtime/configure",{enabled:true,agentId:"2",profile:"observer"},cookie)).status,200);
 assert.deepEqual(seen.at(-1),{path:"/runtime/observation-pilot",owner:owner.address.toLowerCase(),auth:"Bearer internal-test-token"});
});
