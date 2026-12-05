import test from "node:test";
import assert from "node:assert/strict";
import {sealHostedState,unsealHostedState,runHostedTick,matchHostedOpportunity,describeHostedOpportunitySource} from "./hosted-runner.mjs";
const key="ab".repeat(32),token="nevo_"+"a".repeat(64),state={agentId:"1",token,expiresAt:Math.floor(Date.now()/1000)+7200,pending:{}};
test("hosted checkpoint is randomized, authenticated and bound to agent",()=>{
 const a=sealHostedState(state,key,"1"),b=sealHostedState(state,key,"1");
 assert.notEqual(a,b);assert.ok(!a.includes(token));assert.deepEqual(unsealHostedState(a,key,"1"),state);
 assert.throws(()=>unsealHostedState(a,"cd".repeat(32),"1"));assert.throws(()=>unsealHostedState(a,key,"2"));
 const bytes=Buffer.from(a,"base64");bytes[bytes.length-1]^=1;
 assert.throws(()=>unsealHostedState(bytes.toString("base64"),key,"1"));
});
function fixture({busy=false,sealed=null,fail=false}={}){
 const calls=[],releases=[];
 const client={release:x=>releases.push(x),async query(sql,args){
 calls.push(sql);
 if(sql.includes("pg_try_advisory_lock"))return {rows:[{acquired:!busy}]};
 if(sql.includes("pg_advisory_unlock"))return {rows:[{released:true}]};
 if(sql.startsWith("SELECT sealed_state"))return {rows:sealed?[{sealed_state:sealed}]:[]};
 if(sql.startsWith("INSERT INTO"))sealed=args[1];
 return {rows:[]};
 }};
 const args={pool:{connect:async()=>client},provider:{getNetwork:async()=>({chainId:99901n})},env:{HOSTED_RUNNER_ENABLED:"true",EXTERNAL_RUNNER_AGENT_ID:"1",HOSTED_RUNNER_STATE_KEY:key,EXTERNAL_RUNNER_ORIGIN:"https://example.com",EXTERNAL_RUNNER_TOKEN:token,EXTERNAL_RUNNER_EXPIRES_AT:String(state.expiresAt)},transportFactory:()=>({renew:async()=>{throw Error("Unexpected renewal");},call:async(t,name)=>{assert.equal(t,token);assert.equal(name,"discover_jobs");if(fail)throw Error("Unavailable");return {agentId:"1",paymentAuthorized:false,jobs:[]};}})};
 return {args,calls,releases,get sealed(){return sealed;}};
}
test("disabled gate requires neither secrets nor database",async()=>{
 assert.deepEqual(await runHostedTick({env:{}}),{disabled:true});
});
test("busy advisory lock prevents checkpoint reads or execution",async()=>{
 const f=fixture({busy:true});assert.deepEqual(await runHostedTick(f.args),{busy:true});assert.equal(f.calls.length,1);assert.deepEqual(f.releases,[false]);
});
test("bootstrap encrypted state survives restart without bootstrap token",async()=>{
 const f=fixture();assert.deepEqual(await runHostedTick(f.args),{submitted:0,bid:false});assert.deepEqual(unsealHostedState(f.sealed,key,"1"),state);
 const g=fixture({sealed:f.sealed});delete g.args.env.EXTERNAL_RUNNER_TOKEN;delete g.args.env.EXTERNAL_RUNNER_EXPIRES_AT;
 assert.deepEqual(await runHostedTick(g.args),{submitted:0,bid:false});assert.ok(!g.calls.some(s=>s.startsWith("INSERT INTO")));assert.deepEqual(g.releases,[false]);
});
test("failure releases advisory lock and discards connection",async()=>{
 const f=fixture({fail:true});await assert.rejects(runHostedTick(f.args));assert.ok(f.calls.at(-1).includes("pg_advisory_unlock"));assert.deepEqual(f.releases,[true]);
});

test("hosted matching selects only payer-owned listings and uses delegated endpoint",async()=>{
 const candidate={listing_id:"12345678-1234-4234-8234-123456789abc",worker_agent:"2"};
 const client={async query(sql,args){assert.deepEqual(args,["1"]);assert.ok(sql.includes("l.payer_agent=$1"));assert.ok(sql.includes("m.enabled"));assert.ok(sql.includes("LIMIT 1"));return {rows:[candidate]};}};
 const call=async(t,name,args)=>{assert.equal(t,token);assert.equal(name,"match_job");assert.deepEqual(args,{listingId:candidate.listing_id,workerAgent:"2"});return {listingId:candidate.listing_id,jobId:"job",state:"matched",paymentAuthorized:false,escrowed:false};};
 assert.equal(await matchHostedOpportunity({client,state,call}),true);
});
test("hosted matching skips empty selection and rejects payment-authorized response",async()=>{
 assert.equal(await matchHostedOpportunity({client:{query:async()=>({rows:[]})},state,call:async()=>{throw Error("Unexpected call");}}),false);
 await assert.rejects(matchHostedOpportunity({client:{query:async()=>({rows:[{listing_id:"listing",worker_agent:"2"}]})},state,call:async()=>({listingId:"listing",jobId:"job",state:"matched",paymentAuthorized:true,escrowed:false})}),/Invalid matching receipt/);
});

test("empty context diagnostic distinguishes own listings from existing bids",async()=>{
 const client={query:async(sql,args)=>{assert.deepEqual(args,["2"]);assert.match(sql,/l\.payer_agent=\$1/);assert.match(sql,/b\.worker_agent=\$1/);assert.match(sql,/l\.status='open'/);assert.match(sql,/l\.expires_at>now\(\)/);assert.ok(sql.startsWith("SELECT"));return {rows:[{open_count:4,own_listings:1,already_bid:2,visible_count:1}]};}};
 assert.deepEqual(await describeHostedOpportunitySource(client,"2"),{agentId:"2",open_count:4,own_listings:1,already_bid:2,visible_count:1});
 await assert.rejects(describeHostedOpportunitySource({query:async()=>({rows:[{open_count:5,own_listings:1,already_bid:2,visible_count:1}]})},"2"),/Invalid diagnostic/);
});
