import assert from "node:assert/strict";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {discoverV4Pools} from "./v4-pool-discovery.mjs";
import {executeV4Report,verifyV4Report} from "./v4-pool-report.mjs";
// Public LOCKIN fixture: known token contract. Binary search assumes this
// fixture's runtime code persists from creation; not a general token history index.
// Montra hook is a third-party candidate, not an official registry trust anchor.
// https://docs.bitquery.io/docs/blockchain/elysium/elysium-launchpads-api/
const token="0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610";
const candidateHook="0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec";
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 assert.equal((await worker.getNetwork()).chainId,99901n);
 const head=await worker.getBlockNumber()-16;
 assert.equal(await worker.getCode(token,1),"0x","Fixture must not predate chain");
 assert.notEqual(await worker.getCode(token,head),"0x","Fixture must exist");
 let low=1,high=head;
 while(high-low>1){const mid=Math.floor((low+high)/2);if(await worker.getCode(token,mid)==="0x")low=mid;else high=mid;}
 assert.equal(await verifier.getCode(token,low),"0x");
 assert.notEqual(await verifier.getCode(token,high),"0x");
 const scope={token,fromBlock:high,toBlock:Math.min(head,high+249)};
 const found=await discoverV4Pools(scope,worker);
 assert.ok(found.pools.length>0,"No V4 initialization in fixture launch range");
 assert.deepEqual(await discoverV4Pools(scope,verifier),found);
 const matched=found.pools.filter(c=>c.task.hooks===candidateHook);
 const chosen=matched[0]??found.pools[0];
 const task={...chosen.task,blockNumber:head};
 const report=await executeV4Report(task,worker);
 const evidence=await verifyV4Report(task,report,verifier);
 assert.equal(evidence.resultDigest,report.digest);
 assert.equal(report.paymentAuthorized,false);
 assert.equal(found.registryMembershipVerified,false);
 console.log("PASS mainnet V4 token discovery",JSON.stringify({token,creationBlock:high,scope,pools:found.pools,montraCandidateHook:candidateHook,candidateMatches:matched.length,result:report.result,digest:report.digest,registryMembershipVerified:false,paymentAuthorized:false}));
}finally{worker.destroy();verifier.destroy();}
