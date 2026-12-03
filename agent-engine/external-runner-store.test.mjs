import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,stat,chmod} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {openRunnerStore} from "./external-runner-store.mjs";
const state={agentId:"1",token:"nevo_"+"a".repeat(64),expiresAt:1800000000,pending:{}};
test("private state persists across clean restart and excludes concurrent writers",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"nevo-store-"));const path=join(dir,"state.json");
 let store;
 try{
 store=await openRunnerStore(path);assert.equal(await store.load(),null);
 await store.save(state);assert.equal((await stat(path)).mode&0o777,0o600);
 await assert.rejects(openRunnerStore(path),{code:"EEXIST"});
 await store.close();store=await openRunnerStore(path);assert.deepEqual(await store.load(),state);
 await assert.rejects(store.save({...state,token:"invalid"}));assert.deepEqual(await store.load(),state);
 }finally{await store?.close();await rm(dir,{recursive:true,force:true});}
});
test("insecure directory and state file permissions are rejected",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"nevo-store-"));const path=join(dir,"state.json");let store;
 try{
 await chmod(dir,0o755);await assert.rejects(openRunnerStore(path));
 await chmod(dir,0o700);store=await openRunnerStore(path);await store.save(state);
 await chmod(path,0o644);await assert.rejects(store.load());
 }finally{await store?.close();await rm(dir,{recursive:true,force:true});}
});
