import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
const root=resolve('dist');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.json':'application/json'};
http.createServer(async(req,res)=>{
 try {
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
