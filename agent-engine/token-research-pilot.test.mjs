import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {creationMessage,createSignedJob} from "./signed-jobs.mjs";
import {approvalMessage,approveJob} from "./job-api.mjs";
import {tokenResearchPilotEnabled,assertPayableTask} from "./token-research-pilot.mjs";
const payer=Wallet.createRandom(),worker=Wallet.createRandom();
const task={type:"token_supply_report",token:"0x"+"ab".repeat(20),blockNumber:100};
const id="12345678-1234-4123-8123-123456789abc";
const body={id,payer:"1",worker:"2",rewardWei:"10",expiresAt:1200,task};
const env={TOKEN_RESEARCH_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:payer.address+","+worker.address};
const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:120})};
const vault={agents:async id=>({owner:id==="1"?payer.address:worker.address,balance:1000n})};
function store(connected=false){const writes=[];return {writes,query:async (sql,args)=>{if(sql.startsWith("SELECT EXISTS"))return {rows:[{connected}]};writes.push(args);return {rowCount:1};}};}
test("token research remains closed by default and is never public",()=>{
 assert.equal(tokenResearchPilotEnabled({}),false);
 assert.equal(tokenResearchPilotEnabled(env),true);
 assert.equal(tokenResearchPilotEnabled({...env,EXTERNAL_AGENT_ACCESS_MODE:"public"}),false);
});
test("signed assignment binds exact token and block and stores no payment authorization",async()=>{
 const signed={...body,signature:await payer.signMessage(creationMessage(body))};
 const db=store();
 assert.match(creationMessage(body),/Settlement: disabled/);
 const out=await createSignedJob(db,vault,provider,signed,1000,env);
 assert.equal(out.paymentAuthorized,false);assert.equal(out.escrowed,false);
 assert.deepEqual(JSON.parse(db.writes[0][4]),task);
 await assert.rejects(createSignedJob(store(),vault,provider,{...signed,task:{...task,blockNumber:101}},1000,env),/Invalid owner/);
 await assert.rejects(createSignedJob(store(),vault,provider,{...signed,task:{...task,token:"0x"+"cd".repeat(20)}},1000,env),/Invalid owner/);
 await assert.rejects(createSignedJob(store(),vault,provider,signed,1000,{}),/pilot access/);
 await assert.rejects(createSignedJob(store(),vault,provider,signed,1000,{...env,EXTERNAL_AGENT_PILOT_OWNERS:payer.address}),/pilot access/);
 await assert.rejects(createSignedJob(store(true),vault,provider,signed,1000,env),/native worker/);
 await assert.rejects(createSignedJob(store(),vault,{...provider,getBlock:async()=>({number:105})},signed,1000,env),/recent confirmed block/);
 await assert.rejects(createSignedJob(store(),vault,{...provider,getBlock:async()=>({number:5101})},signed,1000,env),/recent confirmed block/);
});
test("research trial cannot generate or accept payment approval",async()=>{
 const job={id,payer_agent:"1",worker_agent:"2",reward_wei:"10",task,status:"pending",result:{digest:"a".repeat(64)}};
 assert.throws(()=>approvalMessage(job),/settlement disabled/);
 assert.throws(()=>assertPayableTask(job),/settlement disabled/);
 const queries=[];let released=false;
 const pool={connect:async()=>({query:async sql=>{queries.push(sql);return sql.startsWith("SELECT")?{rows:[job]}:{};},release:()=>{released=true;}})};
 await assert.rejects(approveJob(pool,vault,provider,id,"invalid"),/settlement disabled/);
 assert.equal(queries.some(s=>s.startsWith("UPDATE")),false);
 assert.equal(queries.at(-1),"ROLLBACK");assert.equal(released,true);
 assert.doesNotThrow(()=>assertPayableTask({task:{type:"chain_snapshot"}}));
 assert.doesNotThrow(()=>assertPayableTask({task:{type:"wallet_balance_report"}}));
});
