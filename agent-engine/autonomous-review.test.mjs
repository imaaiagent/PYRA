import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {runAutonomousReviews} from "./autonomous-review.mjs";
const owner="0x"+"a".repeat(40),block={number:100,hash:"0x"+"b".repeat(64),timestamp:1800000100};
function fixture({recent=false,locked=false,wrongHash=false,wrongOwner=false}={}){
 const result_text=JSON.stringify({type:"chain_snapshot",chainId:99901,blockNumber:100,blockHash:block.hash,timestamp:block.timestamp});
 const row={job_id:"job",id:"job",worker_agent:"1",owner,result_text,result_digest:createHash("sha256").update(result_text).digest("hex"),proposal_created:new Date(1800000200000),job_created:new Date(1800000000000),status:"pending",task:{type:"chain_snapshot"}};
 const calls=[];
 const client={release(){},async query(sql,args){calls.push({sql,args});
 if(sql.startsWith("SELECT p.job_id"))return {rows:locked?[]:[row]};
 if(sql.startsWith("SELECT job_id"))return {rows:recent?[{job_id:"job"}]:[]};
 return {rows:[]};}};
 const pool={async query(sql,args){calls.push({sql,args});return {rows:[{job_id:"job"}]};},connect:async()=>client};
 const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async n=>n==="latest"?{number:111}:wrongHash?{...block,hash:"0x"+"c".repeat(64)}:block};
 return {calls,args:{pool,provider,vault:{agents:async()=>({owner:wrongOwner?"0x"+"d".repeat(40):owner})},env:{EXTERNAL_AGENT_ENABLED:"true",EXTERNAL_AUTONOMY_ENABLED:"true",EXTERNAL_AUTO_REVIEW_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner}}};
}
test("review persists canonical evidence only, never a job approval",async()=>{
 const f=fixture();assert.equal(await runAutonomousReviews(f.args),1);
 const writes=f.calls.filter(x=>/^(INSERT|UPDATE|DELETE)/.test(x.sql));assert.equal(writes.length,1);
 assert.match(writes[0].sql,/INSERT INTO nevo_engine.external_evidence_checks/);
 const evidence=JSON.parse(writes[0].args[2]);assert.equal(evidence.paymentAuthorized,false);assert.equal(evidence.confirmations,12);
});
test("wrong chain evidence or ownership remains unverified",async()=>{
 for(const options of [{wrongHash:true},{wrongOwner:true}]){
 const f=fixture(options);assert.equal(await runAutonomousReviews(f.args),1);
 assert.equal(f.calls.find(x=>x.sql.startsWith("INSERT")).args[2],null);
 }
});
test("recent reviews and locked work are skipped",async()=>{
 for(const options of [{recent:true},{locked:true}]){
 const f=fixture(options);assert.equal(await runAutonomousReviews(f.args),0);assert.ok(!f.calls.some(x=>x.sql.startsWith("INSERT")));
 }
});
test("disabled gate never reads database; batch size bounded",async()=>{
 const f=fixture();assert.equal(await runAutonomousReviews({...f.args,env:{}}),0);assert.equal(f.calls.length,0);
 await assert.rejects(runAutonomousReviews({...f.args,limit:21}));assert.equal(f.calls.length,0);
});

test("opt-in preparation copies only verified result and leaves approval and payment untouched",async()=>{
 const f=fixture();f.args.env.EXTERNAL_PREPARE_VERIFIED_RESULTS_ENABLED="true";
 assert.equal(await runAutonomousReviews(f.args),1);
 const writes=f.calls.filter(x=>/^(INSERT|UPDATE|DELETE)/.test(x.sql));assert.equal(writes.length,2);
 assert.match(writes[1].sql,/SET result=\$2::jsonb WHERE id=\$1 AND status='pending' AND result IS NULL/);
 const result=JSON.parse(writes[1].args[1]);assert.equal(result.paymentAuthorized,false);
 assert.equal(result.digest,createHash("sha256").update(JSON.stringify(result.result)).digest("hex"));
 assert.equal(result.result.blockNumber,100);
 assert.ok(!writes.some(x=>/payment_intents|approval_signature|SET status/.test(x.sql)));
});
test("opt-in preparation rejects invalid evidence and wrong owner",async()=>{
 for(const options of [{wrongHash:true},{wrongOwner:true}]){
 const f=fixture(options);f.args.env.EXTERNAL_PREPARE_VERIFIED_RESULTS_ENABLED="true";
 await runAutonomousReviews(f.args);assert.ok(!f.calls.some(x=>x.sql.startsWith("UPDATE")));
 }
});
