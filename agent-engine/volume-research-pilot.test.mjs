import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,AbiCoder,keccak256} from "ethers";
import {creationMessage,createSignedJob} from "./signed-jobs.mjs";
import {approvalMessage,approveJob} from "./job-api.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
import {nativeQueueTypes,capabilityDirectory} from "./capability-registry.mjs";
const payer=Wallet.createRandom(),worker=Wallet.createRandom();
const a=c=>"0x"+c.repeat(40);
const key={currency0:a("0"),currency1:a("2"),fee:8388608,tickSpacing:200,hooks:a("3")};
const poolId=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],Object.values(key)));
const task={type:"v4_swap_volume_report",pool:{type:"v4_pool_report",...key,token:key.currency1,poolId,blockNumber:100},fromBlock:90};
const id="12345678-1234-4123-8123-123456789abc";
const body={id,payer:"1",worker:"2",rewardWei:"10",expiresAt:1200,task};
const env={VOLUME_RESEARCH_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:payer.address+","+worker.address};
const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:120})};
const vault={agents:async id=>({owner:id==="1"?payer.address:worker.address,balance:1000n})};
function store(connected=false){const writes=[];return {writes,query:async(sql,args)=>{if(sql.startsWith("SELECT EXISTS"))return {rows:[{connected}]};writes.push(args);return {rowCount:1};}};}
test("volume assignment is independently gated and never open bidding or payable",()=>{
 assert.ok(!nativeQueueTypes({}).includes(task.type));
 assert.ok(nativeQueueTypes(env).includes(task.type));
 assert.ok(!nativeQueueTypes({...env,EXTERNAL_AGENT_ACCESS_MODE:"public"}).includes(task.type));
 const c=capabilityDirectory(env).capabilities.find(c=>c.type===task.type);
 assert.equal(c.openBidding,false);assert.equal(c.settlement,"disabled");
});
test("owner signature binds pool key and block range, restricted native worker only",async()=>{
 const signed={...body,signature:await payer.signMessage(creationMessage(body))},db=store();
 assert.match(creationMessage(body),/Settlement: disabled/);assert.match(creationMessage(body),/From block: 90/);
 const out=await createSignedJob(db,vault,provider,signed,1000,env);
 assert.equal(out.paymentAuthorized,false);assert.equal(out.escrowed,false);assert.deepEqual(JSON.parse(db.writes[0][4]),task);
 await assert.rejects(createSignedJob(store(),vault,provider,{...signed,task:{...task,fromBlock:91}},1000,env),/Invalid owner/);
 await assert.rejects(createSignedJob(store(),vault,provider,{...signed,task:{...task,pool:{...task.pool,token:key.currency0}}},1000,env),/Invalid owner/);
 await assert.rejects(createSignedJob(store(),vault,provider,signed,1000,{}),/pilot access/);
 await assert.rejects(createSignedJob(store(),vault,provider,signed,1000,{...env,EXTERNAL_AGENT_PILOT_OWNERS:payer.address}),/pilot access/);
 await assert.rejects(createSignedJob(store(true),vault,provider,signed,1000,env),/native worker/);
 await assert.rejects(createSignedJob(store(),vault,{...provider,getBlock:async()=>({number:105})},signed,1000,env),/confirmed blocks/);
 assert.throws(()=>creationMessage({...body,task:{...task,fromBlock:1,pool:{...task.pool,blockNumber:251}}}),/250 blocks/);
 assert.throws(()=>creationMessage({...body,task:{...task,pool:{...task.pool,hooks:a("4")}}}),/pool key mismatch/);
});
test("volume evidence cannot generate or accept payment authorization",async()=>{
 const job={id,payer_agent:"1",worker_agent:"2",reward_wei:"10",task,status:"pending",result:{digest:"a".repeat(64)}};
 assert.throws(()=>approvalMessage(job),/settlement disabled/);assert.throws(()=>assertPayableTask(job),/settlement disabled/);
 const queries=[];const pool={connect:async()=>({query:async sql=>{queries.push(sql);return sql.startsWith("SELECT")?{rows:[job]}:{};},release(){}})};
 await assert.rejects(approveJob(pool,vault,provider,id,"invalid"),/settlement disabled/);
 assert.equal(queries.some(s=>s.startsWith("UPDATE")),false);assert.equal(queries.at(-1),"ROLLBACK");
});
