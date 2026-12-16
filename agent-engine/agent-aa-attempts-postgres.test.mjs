import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
test("AA journal is immutable and mutually exclusive with direct relay",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2});
 const addr="0x"+"91".repeat(20),router="0x"+"22".repeat(20),vault="0x"+"33".repeat(20),hash=i=>"0x"+i.repeat(64),job=i=>"20000000-0000-4000-8000-00000000000"+i;
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url});
 await pool.query(await readFile(new URL("./agent-aa-attempts.sql",import.meta.url),"utf8"));
 for(const i of [1,2,3]){
  await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,2,1,10,$2)",[job(i),{type:"chain_snapshot"}]);
  await pool.query("INSERT INTO nevo_robinhood.router_intents(job_id,payer_agent,worker_agent,reward_wei,owner,router_address,router_code_hash,vault_address,voucher_digest,typed,signature,observed_from_block) VALUES($1,2,1,10,$2,$3,$4,$5,$6,'{}',$7,1)",[job(i),addr,router,hash("a"),vault,hash(String(i)),"0x"+"a".repeat(130)]);
 }
 const aa=(i,n)=>pool.query("INSERT INTO nevo_robinhood.agent_aa_attempts(job_id,sender,nonce,user_op_hash,operation,maximum_gas_wei) VALUES($1,$2,$3,$4,$5,100)",[job(i),addr,n,hash(String(i+3)),{sender:addr,signature:"0x"+"b".repeat(130)}]);
 const relay=i=>pool.query("INSERT INTO nevo_robinhood.router_relay_attempts(job_id,relayer,nonce,tx_hash,raw_tx) VALUES($1,$2,$3,$4,'0x12')",[job(i),addr,i,hash(String(i+6))]);
 await aa(1,1);await assert.rejects(relay(1),/AA attempt exists/);
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.agent_aa_attempts WHERE job_id=$1",[job(1)]),/immutable/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.agent_aa_attempts SET maximum_gas_wei=1 WHERE job_id=$1",[job(1)]),/immutable/);
 await relay(2);await assert.rejects(aa(2,2),/Legacy relay exists/);
 await assert.rejects(aa(3,1),/duplicate key/);
 const race=await Promise.allSettled([aa(3,3),relay(3)]);assert.equal(race.filter(x=>x.status==="fulfilled").length,1);
 }finally{await pool.end();}
});
