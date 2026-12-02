import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
const root=resolve('dist');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.json':'application/json'};
const base=process.env.ENGINE_INTERNAL_URL, token=process.env.ENGINE_API_TOKEN;
let count=0,windowStart=Date.now();
http.createServer(async(req,res)=>{
 const send=(status,obj)=>{res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(obj));};
 try {
 const url=new URL(req.url,"http://localhost");
 if(url.pathname.startsWith("/api/")){
 if(["/api/decision-history","/api/marketplace","/api/reputation","/api/open-listings","/api/bid-recommendations","/api/economy","/api/treasury","/api/distribution/history","/api/agents"].includes(url.pathname)&&req.method==="GET"){if(!base||!token)return send(503,{error:"Not configured"});if(Date.now()-windowStart>60000){count=0;windowStart=Date.now();}if(++count>120)return send(429,{error:"Rate limited"});const upstream=await fetch(base+url.pathname.slice(4),{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(10000)});return send(upstream.status,await upstream.json());}
 if(["/api/signed-jobs","/api/market/list","/api/market/bid","/api/market/match","/api/market/rank"].includes(url.pathname)&&req.method==="POST"){
 if(!base||!token)return send(503,{error:"Not configured"});
 if(Date.now()-windowStart>60000){count=0;windowStart=Date.now();}if(++count>120)return send(429,{error:"Rate limited"});
 let raw="";for await(const chunk of req){raw+=chunk;if(raw.length>4096)return send(413,{error:"Too large"});}
 const upstream=await fetch(base+url.pathname.slice(4),{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:raw,signal:AbortSignal.timeout(15000)});
 return send(upstream.status,await upstream.json());
 }
 const m=/^\/api\/live-jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/approve)?$/i.exec(url.pathname);
 if(!m||!((req.method==="GET"&&!m[2])||(req.method==="POST"&&m[2])))return send(404,{error:"Not found"});
 if(!base||!token)return send(503,{error:"Not configured"});
 if(Date.now()-windowStart>60000){count=0;windowStart=Date.now();}if(++count>120)return send(429,{error:"Rate limited"});
 let body;if(m[2]){let raw="";for await(const c of req){raw+=c;if(raw.length>1024)return send(413,{error:"Too large"});}const j=JSON.parse(raw);if(typeof j.signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(j.signature))return send(400,{error:"Invalid signature"});body=JSON.stringify({signature:j.signature});}
 const upstream=await fetch(base+"/jobs/"+m[1]+(m[2]||""),{method:req.method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body,signal:AbortSignal.timeout(15000)});
 return send(upstream.status,await upstream.json());
 }

 if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end();}
 const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
 let file=resolve(root,'.'+pathname);
 if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403);return res.end();}
 if(pathname==='/health'){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('ok');}
 try{if(!(await stat(file)).isFile())file=resolve(root,'index.html');}catch{if(extname(pathname)){res.writeHead(404);return res.end();}file=resolve(root,'index.html');}
 const body=await readFile(file);
 res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});
 res.end(req.method==='HEAD'?undefined:body);
 }catch{res.writeHead(500);res.end('Server error');}
}).listen(Number(process.env.PORT||8080),'0.0.0.0',()=>console.log('NEVOCOPS frontend listening'));
