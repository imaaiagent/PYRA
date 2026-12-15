import test from "node:test";
import assert from "node:assert/strict";
import {createReadSender,readFailureCategory,createReadTick} from "./queue-read-rpc.mjs";
test("read sender serializes and retries only bounded read calls",async()=>{
 let now=0,n=0;const calls=[],sleep=async ms=>{now+=ms;};
 const send=createReadSender(async(method)=>{calls.push([method,now]);if(++n<=2)throw Object.assign(Error("private endpoint"),{code:"SERVER_ERROR"});return method;},{sleep,clock:()=>now});
 const result=await Promise.all([send("eth_call",[]),send("eth_getBalance",[])]);
 assert.deepEqual(result,["eth_call","eth_getBalance"]);
 assert.equal(calls.length,4);assert.ok(calls.every((c,i)=>!i||c[1]-calls[i-1][1]>=750));
 await assert.rejects(send("eth_sendRawTransaction",["secret"]),/Read-only/);assert.equal(calls.length,4);
});
test("read sender never retries contract errors and stops after three attempts",async()=>{
 for(const [code,count] of [["CALL_EXCEPTION",1],["SERVER_ERROR",3]]){let calls=0;const send=createReadSender(async()=>{calls++;throw Object.assign(Error("private endpoint"),{code});},{sleep:async()=>{},clock:()=>0});
 await assert.rejects(send("eth_call",[]));assert.equal(calls,count);}
 assert.equal(readFailureCategory({code:"SERVER_ERROR",message:"https://secret"}),"rpc_server_error");
 assert.equal(readFailureCategory({message:"429 rate limit"}),"rate_limited");
});
test("read tick throttles failures and does not overlap",async()=>{
 let now=100;const tick=createReadTick(60000,()=>now);let calls=0;
 await assert.rejects(tick(async()=>{calls++;throw Error("RPC");}));
 assert.deepEqual(await tick(async()=>{calls++;}),{ran:false});now+=60000;
 let release;const pending=tick(()=>new Promise(r=>{release=r;}));assert.deepEqual(await tick(()=>{calls++;}),{ran:false});release(2);
 assert.deepEqual(await pending,{ran:true,value:2});assert.equal(calls,1);
});
