import test from "node:test";
import assert from "node:assert/strict";
import {executeJob} from "./worker.mjs";
const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:10,hash:"0xabc",timestamp:100})};
test("snapshot produces deterministic digest without payment authorization",async()=>{
 const a=await executeJob({type:"chain_snapshot"},provider);
 const b=await executeJob({type:"chain_snapshot"},provider);
 assert.equal(a.digest,b.digest);
 assert.equal(a.paymentAuthorized,false);
 assert.equal(a.result.blockNumber,10);
});
test("unsupported task rejected",async()=>assert.rejects(executeJob({type:"transfer"},provider),/Unsupported/));
test("wrong network rejected",async()=>assert.rejects(executeJob({type:"chain_snapshot"},{...provider,getNetwork:async()=>({chainId:1n})}),/Wrong chain/));
test("missing block rejected",async()=>assert.rejects(executeJob({type:"chain_snapshot"},{...provider,getBlock:async()=>null}),/Block unavailable/));
