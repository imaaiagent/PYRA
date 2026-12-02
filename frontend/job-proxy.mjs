import http from "node:http";
import {createReadStream} from "node:fs";
import {stat} from "node:fs/promises";
import path from "node:path";
const root=path.resolve("dist"), base=process.env.ENGINE_INTERNAL_URL, token=process.env.ENGINE_API_TOKEN;
const types={".html":"text/html",".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".woff2":"font/woff2",".ico":"image/x-icon"};
let count=0,windowStart=Date.now();
http.createServer(async(req,res)=>{
 const send=(status,obj)=>{res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(obj));};
 try{
 const url=new URL(req.url,"http://localhost");
 if(url.pathname.startsWith("/api/")){
 const m=/^\/api\/live-jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/approve)?$/i.exec(url.pathname);
 if(!m||!((req.method==="GET"&&!m[2])||(req.method==="POST"&&m[2])))return send(404,{error:"Not found"});
 if(!base||!token)return send(503,{error:"Not configured"});
 if(Date.now()-windowStart>60000){count=0;windowStart=Date.now();}if(++count>120)return send(429,{error:"Rate limited"});
 let body;if(m[2]){let raw="";for await(const c of req){raw+=c;if(raw.length>1024)return send(413,{error:"Too large"});}const j=JSON.parse(raw);if(typeof j.signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(j.signature))return send(400,{error:"Invalid signature"});body=JSON.stringify({signature:j.signature});}
 const upstream=await fetch(base+"/jobs/"+m[1]+(m[2]||""),{method:req.method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body,signal:AbortSignal.timeout(15000)});
 return send(upstream.status,await upstream.json());
 }
 if(!["GET","HEAD"].includes(req.method))return send(405,{error:"Method not allowed"});
 let file=path.resolve(root,"."+decodeURIComponent(url.pathname));if(!file.startsWith(root+path.sep)&&file!==root)return send(404,{error:"Not found"});
 try{if(!(await stat(file)).isFile())file=path.join(root,"index.html");}catch{file=path.join(root,"index.html");}
 res.writeHead(200,{"Content-Type":types[path.extname(file)]||"application/octet-stream","X-Content-Type-Options":"nosniff"});if(req.method==="HEAD")return res.end();createReadStream(file).pipe(res);
 }catch{return send(502,{error:"Request failed"});}
}).listen(Number(process.env.PORT||8080),"0.0.0.0");
