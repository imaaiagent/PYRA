import {open,readFile,rename,unlink,lstat} from "node:fs/promises";
import {dirname,resolve} from "node:path";
import {randomUUID} from "node:crypto";
const validToken=t=>typeof t==="string"&&/^nevo_[0-9a-f]{64}$/.test(t);
export function validateState(s){
 if(!s||typeof s!=="object"||!validToken(s.token)||typeof s.agentId!=="string"||!/^[1-9][0-9]{0,77}$/.test(s.agentId)||!Number.isSafeInteger(s.expiresAt)||!s.pending||typeof s.pending!=="object"||Array.isArray(s.pending)||Object.keys(s.pending).length>10000)throw Error("Invalid persisted runner state");
 for(const [id,p] of Object.entries(s.pending))if(!/^[0-9a-f-]{36}$/.test(id)||!p||typeof p.done!=="boolean"||typeof p.result!=="string"||Buffer.byteLength(p.result)>2048)throw Error("Invalid persisted evidence");
 return s;
}
export async function openRunnerStore(path){
 const file=resolve(path),lock=file+".lock";
 const dir=await lstat(dirname(file));
 if(!dir.isDirectory()||dir.isSymbolicLink()||(dir.mode&0o077)!==0)throw Error("Runner state directory must be private (0700)");
 // Exclusive lock. After an unclean exit, an operator must verify the old process
 // has stopped before removing the lock. Never steal a potentially active lock.
 const handle=await open(lock,"wx",0o600);
 let closed=false;
 return {
 async load(){
 if(closed)throw Error("Store closed");
 try{
 const info=await lstat(file);
 if(!info.isFile()||info.isSymbolicLink()||(info.mode&0o077)!==0||info.size>32*1024*1024)throw Error("Unsafe state file");
 return validateState(JSON.parse(await readFile(file,"utf8")));
 }catch(e){if(e.code==="ENOENT")return null;throw e;}
 },
 async save(state){
 if(closed)throw Error("Store closed");
 validateState(state);
 const temp=file+"."+randomUUID()+".tmp";
 let h;
 try{
 h=await open(temp,"wx",0o600);await h.writeFile(JSON.stringify(state));await h.sync();await h.close();h=null;
 await rename(temp,file);
 const d=await open(dirname(file),"r");try{await d.sync();}finally{await d.close();}
 }finally{if(h)await h.close().catch(()=>{});await unlink(temp).catch(()=>{});}
 },
 async close(){if(closed)return;closed=true;await handle.close();await unlink(lock);}
 };
}
