import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {Wallet} from "ethers";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {configureEnrollment,enrollmentMessage} from "./agent-capability-preferences.mjs";
import {enqueueSelfResearch,researchMessage,runSelfResearchOnce,listSelfResearch} from "./self-research.mjs";
import {verifyRegisteredTask} from "./capability-registry.mjs";
// Only an ephemeral CI database; never use deployed DATABASE_URL.
if(process.env.NEVOCOPS_ISOLATED_SMOKE!=="true"||process.env.GITHUB_ACTIONS!=="true")throw Error("Isolated CI required");
const pool=new pg.Pool({connectionString:"postgresql://nevo:ci-only-password@localhost:5432/nevo_test"});
const allowed=new Set(["eth_chainId","eth_blockNumber","eth_getBlockByNumber","eth_getCode","eth_getStorageAt","eth_call"]);
class ReadOnlyProvider extends PacedProvider{
 send(method,params){if(!allowed.has(method))throw Error("Non-read RPC denied");return super.send(method,params);}
}
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new ReadOnlyProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1}),verifier=new ReadOnlyProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const owner=Wallet.createRandom(),address=owner.address.toLowerCase(),agentId="1";
// Synthetic ownership only. The wallet has no on-chain agent registration.
const vault={agents:async id=>{assert.equal(id,agentId);return {owner:owner.address};}};
const env={SELF_RESEARCH_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:address};
const token="0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610";
const now=()=>Math.floor(Date.now()/1000);
try{
 await pool.query(await readFile(new URL("./jobs.sql",import.meta.url),"utf8"));
 assert.equal((await worker.getNetwork()).chainId,99901n);
 const enrollment={agentId,revision:0,expiresAt:now()+300,capabilities:["token_supply_report","contract_security_report"]};
 const saved=await configureEnrollment(pool,worker,vault,address,{...enrollment,signature:await owner.signMessage(enrollmentMessage(enrollment))});
 assert.equal(saved.revision,1);assert.equal(saved.paymentAuthorized,false);
 const blockNumber=await worker.getBlockNumber()-16;
 for(const task of [{type:"token_supply_report",token,blockNumber},{type:"contract_security_report",contract:token,blockNumber}]){
  const input={id:randomUUID(),agentId,task,expiresAt:now()+300};
  const signed={...input,signature:await owner.signMessage(researchMessage(input))};
  assert.equal((await enqueueSelfResearch(pool,worker,vault,address,signed,env)).state,"queued");
  await assert.rejects(enqueueSelfResearch(pool,worker,vault,address,signed,env),/already used/);
  const run=()=>runSelfResearchOnce({pool,provider:worker,vault,env,verify:(t,o)=>verifyRegisteredTask(t,o,verifier)});
  const claims=await Promise.all([run(),run()]);
  assert.equal(claims.filter(Boolean).length,1,"Exactly one queue claim");
  const history=await listSelfResearch(pool,worker,vault,address,agentId,env);
  const row=history.requests.find(x=>x.id===input.id);
  assert.equal(row.state,"verified","Actual queue execution and evidence publication");
  assert.equal(row.evidence.resultDigest,row.result.digest);
  assert.equal(row.result.paymentAuthorized,false);
  // Verify the report after the actual JSONB write/read boundary.
  const checked=await verifyRegisteredTask(task,row.result,verifier);
  assert.equal(checked.resultDigest,row.result.digest);
  assert.equal(checked.paymentAuthorized,false);
  console.log("PASS isolated signed research lifecycle",JSON.stringify({task:task.type,blockNumber,digest:row.result.digest,chainId:row.result.result.chainId,state:row.state,ownership:"fixture",database:"ephemeral_postgres",paymentAuthorized:false}));
 }
 const {rows:[counts]}=await pool.query("SELECT (SELECT count(*)::int FROM nevo_engine.jobs) AS jobs,(SELECT count(*)::int FROM nevo_engine.payment_intents) AS payments,(SELECT count(*)::int FROM nevo_engine.self_research_requests WHERE state='verified') AS verified");
 assert.deepEqual(counts,{jobs:0,payments:0,verified:2});
 console.log("PASS isolated research accounting",JSON.stringify(counts));
}finally{worker.destroy();verifier.destroy();await pool.end();}
