import {walletAuth,sessionOwner} from "./wallet-auth.mjs";
import {dispatchMcp} from "./mcp-gateway.mjs";
import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
const root=resolve('dist');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.json':'application/json'};
const base=process.env.ENGINE_INTERNAL_URL, token=process.env.ENGINE_API_TOKEN;
const quotas={read:{count:0,start:Date.now(),limit:600},write:{count:0,start:Date.now(),limit:60}};
function allowed(method){const q=method==='GET'?quotas.read:quotas.write;if(Date.now()-q.start>=60000){q.start=Date.now();q.count=0;}return ++q.count<=q.limit;}
const cache=new Map(),pending=new Map();
const observationPilotAllowed=(owner,agent)=>process.env.RUNTIME_OBSERVATION_PILOT_ENABLED==="true"&&typeof owner==="string"&&/^0x[0-9a-f]{40}$/i.test(owner)&&owner.toLowerCase()===process.env.RUNTIME_OBSERVATION_PILOT_OWNER?.toLowerCase()&&typeof agent==="string"&&/^[1-9][0-9]{0,77}$/.test(agent)&&agent===process.env.RUNTIME_OBSERVATION_PILOT_AGENT_ID;
async function readUpstream(path){
 if(path==="/open-listings"){const r=await fetch(base+path,{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(10000),redirect:"error",cache:"no-store"});return {status:r.status,data:await r.json()};}
 const hit=cache.get(path);if(hit&&Date.now()-hit.at<10000)return hit;
 if(pending.has(path))return pending.get(path);
 const work=(async()=>{const r=await fetch(base+path,{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(10000),redirect:"error"});const value={status:r.status,data:await r.json(),at:Date.now()};if(r.ok)cache.set(path,value);return value;})();
 pending.set(path,work);try{return await work;}finally{pending.delete(path);}
}
http.createServer({requestTimeout:20000,headersTimeout:10000,maxHeaderSize:8192},async(req,res)=>{
 res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("X-Frame-Options","DENY");res.setHeader("Referrer-Policy","no-referrer");res.setHeader("Permissions-Policy","camera=(), microphone=(), geolocation=()");
 const send=(status,obj)=>{res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(obj));};
 try {
 const url=new URL(req.url,"http://localhost");
 const publicPreview=process.env.NEVOCOPS_PUBLIC_PREVIEW==="true";
 if(url.pathname==="/api/access-mode"&&req.method==="GET")return send(200,{mode:publicPreview?"public_preview":"pilot"});
 if(/^\/api\/auth\/(?:challenge|verify|session|logout)$/.test(url.pathname)){if(!allowed(req.method))return send(429,{error:"Rate limited"});return await walletAuth(req,res,send,url.pathname);}
 if(/^\/api\/fee-recovery-authorization\/[0-9a-f-]{36}$/.test(url.pathname)&&["GET","POST"].includes(req.method)){
  const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
  if(process.env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED!=="true"&&process.env.VERION_VERSIONED_AUTHORIZATION_ENABLED!=="true")return send(404,{error:"Recovery authorization unavailable"});
  if(!base||!token)return send(503,{error:"Not configured"});if(!allowed(req.method))return send(429,{error:"Rate limited"});
  let body;
  if(req.method==="POST"){
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
   body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>2048)return send(413,{error:"Too large"});}
  }
  const upstream=await fetch(base+url.pathname.slice(4),{method:req.method,headers:{Authorization:"Bearer "+token,"X-Nevo-Owner":owner,"Content-Type":"application/json"},body,signal:AbortSignal.timeout(25000),redirect:"error",cache:"no-store"});
  return send(upstream.status,await upstream.json());
 }
 if(/^\/api\/(?:settlement-preview|fee-recovery-status|fee-recovery-preview)\/[0-9a-f-]{36}$/.test(url.pathname)&&req.method==="GET"){
 const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
 if(!base||!token)return send(503,{error:"Not configured"});if(!allowed(req.method))return send(429,{error:"Rate limited"});
 const upstream=await fetch(base+url.pathname.slice(4),{headers:{Authorization:"Bearer "+token,"X-Nevo-Owner":owner},signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store"});return send(upstream.status,await upstream.json());
 }
 if(/^\/api\/settlement-reservation\/[0-9a-f-]{36}$/.test(url.pathname)&&req.method==="POST"){
  const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
  if(process.env.NATIVE_SETTLEMENT_RESERVATION_ENABLED!=="true")return send(403,{error:"Native reservation disabled"});
  if(!base||!token)return send(503,{error:"Not configured"});if(!allowed(req.method))return send(429,{error:"Rate limited"});
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
  let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
  const upstream=await fetch(base+url.pathname.slice(4),{method:"POST",headers:{Authorization:"Bearer "+token,"X-Nevo-Owner":owner,"Content-Type":"application/json"},body,signal:AbortSignal.timeout(20000),redirect:"error",cache:"no-store"});return send(upstream.status,await upstream.json());
 }
 if(/^\/api\/local-settlement\/[0-9a-f-]{36}\/(prepare|reconcile)$/.test(url.pathname)&&req.method==="POST"){
 const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
 if(url.pathname.endsWith("/prepare")&&process.env.LOCAL_SETTLEMENT_PILOT_ENABLED!=="true")return send(403,{error:"Local pilot disabled"});
 if(!base||!token)return send(503,{error:"Not configured"});if(!allowed(req.method))return send(429,{error:"Rate limited"});
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
 let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
 const upstream=await fetch(base+url.pathname.slice(4),{method:"POST",headers:{Authorization:"Bearer "+token,"X-Nevo-Owner":owner,"Content-Type":"application/json"},body,signal:AbortSignal.timeout(25000),redirect:"error",cache:"no-store"});return send(upstream.status,await upstream.json());
 }
 const enrollmentRoute=/^\/api\/my-agents\/([1-9][0-9]{0,77})\/(?:capabilities|research|assignments|market-automation|gas-wallet-review|privy-job-consent|payment-setup|runtime-observation)$/.exec(url.pathname);
 if(enrollmentRoute&&["GET","POST"].includes(req.method)){
  if(url.pathname.endsWith("/payment-setup")&&req.method!=="GET")return send(405,{error:"Read-only payment setup"});
  if(url.pathname.endsWith("/runtime-observation")&&req.method!=="GET")return send(405,{error:"Read-only runtime observation"});
  const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
  if(url.pathname.endsWith("/privy-job-consent")&&process.env.STANDARD_PRIVY_CONSENT_UI_ENABLED!=="true")return send(404,{error:"Consent unavailable"});
  if(req.method==="POST"&&url.pathname.endsWith("/assignments")&&process.env.ASSIGNMENT_PILOT_ENABLED!=="true")return send(403,{error:"Assignment pilot disabled"});
  if(publicPreview&&req.method==="POST"&&url.pathname.endsWith("/research")&&process.env.SELF_RESEARCH_PILOT_ENABLED!=="true")return send(403,{error:"Research pilot disabled"});
  if(!base||!token)return send(503,{error:"Not configured"});if(!allowed(req.method))return send(429,{error:"Rate limited"});
  let body;if(req.method==="POST"){
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
   const parts=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>4096)return send(413,{error:"Too large"});parts.push(chunk);}
   body=Buffer.concat(parts).toString("utf8");
  }
  const upstream=await fetch(base+url.pathname.slice(4),{method:req.method,headers:{Authorization:"Bearer "+token,"X-Nevo-Owner":owner,"Content-Type":"application/json"},body,signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store"});
  return send(upstream.status,await upstream.json());
 }
 if(req.method==="GET"&&/^\/api\/my-agents(?:\/[1-9][0-9]{0,77})?$/.test(url.pathname)){
  const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
  const before=url.searchParams.get("before");if(before!==null&&(!/^[1-9][0-9]{0,77}$/.test(before)||url.pathname!=="/api/my-agents"))return send(400,{error:"Invalid cursor"});
  if(!base||!token)return send(503,{error:"Not configured"});if(!allowed(req.method))return send(429,{error:"Rate limited"});
  const upstream=await fetch(base+url.pathname.slice(4),{headers:{Authorization:"Bearer "+token,"X-Nevo-Owner":owner,...(before?{"X-Nevo-Before":before}:{})},signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store"});
  return send(upstream.status,await upstream.json());
 }
 if(publicPreview&&url.pathname==="/api/market/pilot"&&req.method==="GET"){return send(200,{enabled:process.env.MARKET_PILOT_ENABLED==="true"&&!!sessionOwner(req)});}
 if(publicPreview&&req.method==="POST"&&["/api/market/list","/api/market/bid","/api/market/match","/api/market/rank"].includes(url.pathname)){
 if(process.env.MARKET_PILOT_ENABLED!=="true")return send(403,{error:"Marketplace pilot disabled"});
 const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
 if(!base||!token)return send(503,{error:"Not configured"});
 if(!allowed(req.method))return send(429,{error:"Rate limited"});
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
 let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
 const upstream=await fetch(base+url.pathname.slice(4),{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","X-Nevo-Owner":owner},body,signal:AbortSignal.timeout(15000),redirect:"error"});const result=await upstream.json();if(upstream.ok)cache.clear();return send(upstream.status,result);
 }
 // Consent is an owner-bound, explicitly enabled pilot exception, not payment execution.
 if(url.pathname==="/api/settlement/configure"&&req.method==="POST"){
 const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
 if(!base||!token)return send(503,{error:"Not configured"});
 if(!allowed(req.method))return send(429,{error:"Rate limited"});
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
 let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
 const input=JSON.parse(body);if(!input||typeof input.enabled!=="boolean")return send(400,{error:"Invalid settlement input"});
 if(input.enabled&&process.env.SETTLEMENT_CONSENT_PILOT_ENABLED!=="true")return send(403,{error:"Settlement consent pilot disabled"});
 const upstream=await fetch(base+"/settlement/configure",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","X-Nevo-Owner":owner},body,signal:AbortSignal.timeout(15000),redirect:"error"});
 return send(upstream.status,await upstream.json());
 }
 if(publicPreview&&url.pathname==="/api/runtime/observation-pilot"&&req.method==="GET"){return send(200,{enabled:observationPilotAllowed(sessionOwner(req),url.searchParams.get("agent"))});}
 if(publicPreview&&url.pathname==="/api/runtime/configure"&&req.method==="POST"){
 const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
 if(!base||!token)return send(503,{error:"Not configured"});
 if(!allowed(req.method))return send(429,{error:"Rate limited"});
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
 let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
 const input=JSON.parse(body);if(!input||typeof input.enabled!=="boolean"||(input.enabled&&(!observationPilotAllowed(owner,input.agentId)||input.profile!=="observer")))return send(403,{error:"Only paused agent setup or restricted observation pilot is allowed"});
 const upstream=await fetch(base+(input.enabled?"/runtime/observation-pilot":"/runtime/configure"),{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","X-Nevo-Owner":owner},body,signal:AbortSignal.timeout(15000),redirect:"error"});return send(upstream.status,await upstream.json());
 }
 if(publicPreview&&(url.pathname==="/mcp"||(url.pathname.startsWith("/api/")&&(req.method!=="GET"||!["/api/economy","/api/job-history","/api/agents","/api/open-listings","/api/job-capabilities"].includes(url.pathname)))))return send(403,{error:"Public preview is read-only"});

 if(url.pathname==="/mcp"){
  if(process.env.EXTERNAL_MCP_ENABLED!=="true"||!base)return send(503,{error:"MCP unavailable"});
  if(req.headers.origin&&req.headers.origin!==process.env.EXTERNAL_MCP_ALLOWED_ORIGIN)return send(403,{error:"Origin not allowed"});
  if(req.method!=="POST"){res.setHeader("Allow","POST");return send(405,{error:"Method not allowed"});}
  if(!allowed(req.method))return send(429,{error:"Rate limited"});
  const credential=req.headers.authorization;
  if(typeof credential!=="string"||!/^Bearer nevo_[0-9a-f]{64}$/.test(credential)){res.setHeader("WWW-Authenticate","Bearer");return send(401,{error:"External authorization required"});}
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
  const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>8192)return send(413,{error:"Too large"});chunks.push(chunk);}
  let message;try{message=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{return send(400,{jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}});}
  // Verify the bearer on every request, including initialization and tool discovery.
  const upstream=await fetch(base+"/external/context",{headers:{Authorization:credential},signal:AbortSignal.timeout(10000),redirect:"error"});
  if(!upstream.ok)return send(upstream.status===401?401:503,{error:"External context unavailable"});
  const context=await upstream.json();
  if(context.scope!=="read_only"||!Array.isArray(context.cases))return send(502,{error:"Invalid external context"});
  const placeBid=process.env.EXTERNAL_BIDDING_ENABLED==="true"?async args=>{
   const response=await fetch(base+"/external/bidding/place",{method:"POST",headers:{Authorization:credential,"Content-Type":"application/json"},body:JSON.stringify(args),signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store"});
   if(!response.ok)throw Error("Bid rejected");
   return response.json();
  }:undefined;
  const submitResult=process.env.EXTERNAL_AUTONOMY_ENABLED==="true"?async args=>{
   const response=await fetch(base+"/external/autonomy/submit",{method:"POST",headers:{Authorization:credential,"Content-Type":"application/json"},body:JSON.stringify(args),signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store"});
   if(!response.ok)throw Error("Submission rejected");
   return response.json();
  }:undefined;
  const matchJob=process.env.EXTERNAL_AUTONOMY_ENABLED==="true"&&process.env.EXTERNAL_MATCHING_ENABLED==="true"?async args=>{
   const response=await fetch(base+"/external/matching/execute",{method:"POST",headers:{Authorization:credential,"Content-Type":"application/json"},body:JSON.stringify(args),signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store"});
   if(!response.ok)throw Error("Assignment rejected");
   return response.json();
  }:undefined;
  const result=await dispatchMcp(message,async()=>context,{placeBid,submitResult,matchJob});
  if(result===null){res.writeHead(202,{"Cache-Control":"no-store"});return res.end();}
  return send(200,result);
 }
 if(url.pathname.startsWith("/api/")){
 if(["/api/external/autonomy/rotate","/api/external/autonomy/submit"].includes(url.pathname)){
 if(process.env.EXTERNAL_MCP_ENABLED!=="true"||process.env.EXTERNAL_AUTONOMY_ENABLED!=="true"||!base)return send(503,{error:"Autonomy unavailable"});
 if(req.method!=="POST")return send(405,{error:"Method not allowed"});
 if(req.headers.origin&&req.headers.origin!==process.env.EXTERNAL_MCP_ALLOWED_ORIGIN)return send(403,{error:"Origin not allowed"});
 if(!allowed(req.method))return send(429,{error:"Rate limited"});
 const credential=req.headers.authorization;
 if(typeof credential!=="string"||!/^Bearer nevo_[0-9a-f]{64}$/.test(credential))return send(401,{error:"External authorization required"});
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
 const parts=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>4096)return send(413,{error:"Too large"});parts.push(chunk);}
 const upstream=await fetch(base+url.pathname.slice(4),{method:"POST",headers:{Authorization:credential,"Content-Type":"application/json"},body:Buffer.concat(parts),signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store"});
 return send(upstream.status,await upstream.json());
 }
 if(url.pathname==="/api/external/matching/configure"&&(process.env.EXTERNAL_MCP_ENABLED!=="true"||process.env.EXTERNAL_AUTONOMY_ENABLED!=="true"||process.env.EXTERNAL_MATCHING_ENABLED!=="true"))return send(503,{error:"Matching unavailable"});
 if(url.pathname==="/api/external/autonomy/configure"&&process.env.EXTERNAL_MCP_ENABLED!=="true")return send(503,{error:"Autonomy unavailable"});
 if(url.pathname==="/api/external/bidding/policy"&&(process.env.EXTERNAL_MCP_ENABLED!=="true"||process.env.EXTERNAL_BIDDING_ENABLED!=="true"))return send(503,{error:"External bidding unavailable"});
 if(["/api/external/jobs/propose","/api/external/jobs/review"].includes(url.pathname)&&(process.env.EXTERNAL_MCP_ENABLED!=="true"||process.env.EXTERNAL_JOB_PROPOSALS_ENABLED!=="true"))return send(503,{error:"External job proposals unavailable"});
 if(["/api/external/context","/api/external/configure"].includes(url.pathname)&&process.env.EXTERNAL_MCP_ENABLED!=="true")return send(503,{error:"External agent connections unavailable"});

 if(url.pathname==="/api/external/context"&&req.method==="GET"){
  if(!base)return send(503,{error:"Not configured"});
  if(!allowed(req.method))return send(429,{error:"Rate limited"});
  const credential=req.headers.authorization;
  if(typeof credential!=="string"||!/^Bearer nevo_[0-9a-f]{64}$/.test(credential))return send(401,{error:"External authorization required"});
  const upstream=await fetch(base+"/external/context",{headers:{Authorization:credential},signal:AbortSignal.timeout(10000),redirect:"error"});
  return send(upstream.status,await upstream.json());
 }

 if(req.method==="POST"&&!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
 if(req.method==="GET"&&["/api/runtime","/api/decision-history"].includes(url.pathname))return send(sessionOwner(req)?404:401,{error:sessionOwner(req)?"Use My Agents":"Sign first"});
 if(req.method==="GET"&&/^\/api\/runtime\/(?:cases|inference)\/[1-9][0-9]{0,77}$/.test(url.pathname)){
 const owner=sessionOwner(req);if(!owner)return send(401,{error:"Sign first"});
 if(!base||!token)return send(503,{error:"Not configured"});if(!allowed(req.method))return send(429,{error:"Rate limited"});
 const upstream=await fetch(base+url.pathname.slice(4),{headers:{Authorization:"Bearer "+token,"X-Nevo-Owner":owner},signal:AbortSignal.timeout(10000),redirect:"error",cache:"no-store"});
 return send(upstream.status,await upstream.json());
 }
 if(["/api/job-capabilities","/api/job-history","/api/decision-history","/api/marketplace","/api/reputation","/api/open-listings","/api/bid-recommendations","/api/economy","/api/treasury","/api/distribution/history","/api/agents","/api/runtime","/api/runtime/inference/funding"].includes(url.pathname)&&req.method==="GET"){if(!base||!token)return send(503,{error:"Not configured"});if(!allowed(req.method))return send(429,{error:"Rate limited"});const upstream=await readUpstream(url.pathname.slice(4));return send(upstream.status,upstream.data);}
 if(["/api/signed-jobs","/api/market/list","/api/market/bid","/api/market/match","/api/market/rank","/api/runtime/configure","/api/runtime/inference/budget","/api/runtime/inference/claim","/api/runtime/inference/deposit-preflight","/api/external/configure","/api/external/jobs/propose","/api/external/jobs/review","/api/external/bidding/policy","/api/external/autonomy/configure","/api/external/matching/configure","/api/settlement/configure","/api/external/autonomy/quotas","/api/runtime/trial/execute","/api/runtime/trial/status"].includes(url.pathname)&&req.method==="POST"){
 if(!base||!token)return send(503,{error:"Not configured"});
 if(!allowed(req.method))return send(429,{error:"Rate limited"});
 const parts=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>4096)return send(413,{error:"Too large"});parts.push(chunk);}const raw=Buffer.concat(parts).toString("utf8");const parsed=JSON.parse(raw);if(!parsed||Array.isArray(parsed)||typeof parsed!=="object")return send(400,{error:"JSON object required"});
 const upstream=await fetch(base+url.pathname.slice(4),{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:raw,signal:AbortSignal.timeout(url.pathname==="/api/runtime/trial/execute"?45000:15000),redirect:"error"});
 const result=await upstream.json();if(upstream.ok)cache.clear();return send(upstream.status,result);
 }
 const m=/^\/api\/live-jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/approve)?$/i.exec(url.pathname);
 if(!m||!((req.method==="GET"&&!m[2])||(req.method==="POST"&&m[2])))return send(404,{error:"Not found"});
 if(!base||!token)return send(503,{error:"Not configured"});
 if(!allowed(req.method))return send(429,{error:"Rate limited"});
 let body;if(m[2]){const parts=[];let bytes=0;for await(const c of req){bytes+=c.length;if(bytes>1024)return send(413,{error:"Too large"});parts.push(c);}const j=JSON.parse(Buffer.concat(parts).toString("utf8"));if(!j||typeof j!=="object")return send(400,{error:"Invalid signature"});if(typeof j.signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(j.signature))return send(400,{error:"Invalid signature"});body=JSON.stringify({signature:j.signature});}
 const upstream=await fetch(base+"/jobs/"+m[1]+(m[2]||""),{method:req.method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body,signal:AbortSignal.timeout(15000),redirect:"error"});
 return send(upstream.status,await upstream.json());
 }

 if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end();}
 const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
 if(pathname==='/version'&&req.method==='GET'){const revision=process.env.RAILWAY_GIT_COMMIT_SHA||null;return send(200,{app:'VERION',revision:revision&&/^[a-f0-9]{40}$/i.test(revision)?revision:null});}
 let file=resolve(root,'.'+pathname);
 if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403);return res.end();}
 if(pathname==='/health'){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('ok');}
 try{if(!(await stat(file)).isFile())file=resolve(root,'index.html');}catch{if(extname(pathname)){res.writeHead(404);return res.end();}file=resolve(root,'index.html');}
 const body=await readFile(file);
 res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});
 res.end(req.method==='HEAD'?undefined:body);
 }catch(e){if(res.headersSent)return res.end();return send(e instanceof SyntaxError?400:502,{error:e instanceof SyntaxError?"Invalid JSON":"Service unavailable"});}
}).listen(Number(process.env.PORT||8080),'0.0.0.0',function(){console.log('VERION frontend listening',this.address().port);});
