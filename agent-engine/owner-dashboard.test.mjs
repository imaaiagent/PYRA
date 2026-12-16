import test from "node:test";
import assert from "node:assert/strict";
import {ownerDirectory,ownerDetail,ownedAgent} from "./owner-dashboard.mjs";
const a="0x"+"11".repeat(20),b="0x"+"22".repeat(20),zero="0x"+"00".repeat(20);
const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>({number:123,hash:"block"})};
const vault={count:async()=>23n,agents:async id=>({owner:[1n,23n].includes(BigInt(id))?a:b,operator:zero,balance:100n,dailyLimit:10n,maxPayment:5n})};
test("owner directory pages scan registered IDs and return only on-chain owned records",async()=>{
 const pool={query:async(sql,params)=>{assert.match(sql,/lower\(owner\)=\$1/);assert.equal(params[0],a);assert.ok(params[1].every(x=>["1","23"].includes(x)));return {rows:params[1].map(id=>({agent_id:id,name:"Owned "+id,profile:"observer"}))};}};
 const first=await ownerDirectory(pool,provider,vault,a);assert.deepEqual(first.agents.map(x=>x.id),["23"]);assert.equal(first.nextBefore,"4");assert.equal(first.agents[0].name,"Owned 23");
 const last=await ownerDirectory(pool,provider,vault,a,first.nextBefore);assert.deepEqual(last.agents.map(x=>x.id),["1"]);assert.equal(last.nextBefore,null);
 assert.equal(await ownedAgent(provider,vault,a,"2"),null);
});
test("owner detail rejects other wallets before database access and scopes all queries",async()=>{
 const denied={query:async()=>{throw Error("Cross-owner query must not run");}};assert.equal(await ownerDetail(denied,provider,vault,a,"2"),null);
 const seen=[],pool={query:async(sql,params)=>{seen.push({sql,params});return {rows:sql.includes(" AS earned_wei")?[{earned_wei:"5",spent_wei:"0",settled_jobs:"1"}]:sql.includes("to_regclass")?[{present:true}]:sql.includes("SELECT state,gas_wallet")?[{state:"requested"}]:[]};}};
 const d=await ownerDetail(pool,provider,vault,a,"1");assert.equal(d.owner,a);assert.equal(d.agent.id,"1");assert.equal(d.account.earned_wei,"5");assert.match(seen[1].sql,/router_gas_bounty_wei/);assert.match(seen[2].sql,/COALESCE\(p.tx_hash,la.tx_hash,ri.tx_hash\)/);assert.doesNotMatch(seen[2].sql,/ri.signature|ri.typed/);assert.equal(seen.length,9);assert.match(seen[7].sql,/to_regclass/);assert.match(seen[8].sql,/agent_id=\$1 AND owner=\$2/);assert.deepEqual(seen[8].params,["1",a]);assert.equal(d.setup.standardGas.status,"request_pending");assert.equal(d.setup.standardGas.paymentAuthorized,false);assert.equal(d.setup.standardGas.provisioningAvailable,false);assert.deepEqual(seen[4].params,["1","1"]);assert.deepEqual(seen[5].params,["1",a]);assert.deepEqual(seen[6].params,["1",a]);assert.equal(d.setup.publicExecutionAvailable,false);assert.equal(d.setup.consentStatus,"not_configured");assert.equal(d.setup.funded,true);assert.equal(d.discovery.status,"runtime_inactive");assert.equal(d.discovery.paymentAuthorized,false);assert.ok(seen.filter((_,i)=>i!==7).every(x=>x.params[0]==="1"));assert.deepEqual(seen[0].params,["1",a]);
});
test("owner scope fails closed on wrong network or changed canonical block",async()=>{
 await assert.rejects(ownerDirectory({}, {...provider,getNetwork:async()=>({chainId:1n})},vault,a),/Wrong network/);
 let n=0;await assert.rejects(ownerDirectory({}, {...provider,getBlock:async()=>({number:123,hash:String(n++)})},vault,a),/Block changed/);
});

test("owner detail degrades safely when standard gas wallet schema is missing",async()=>{const seen=[],pool={query:async(sql,params)=>{seen.push({sql,params});return {rows:sql.includes(" AS earned_wei")?[{earned_wei:"0",spent_wei:"0",settled_jobs:"0"}]:sql.includes("to_regclass")?[{present:false}]:[]};}};const d=await ownerDetail(pool,provider,vault,a,"1");assert.equal(d.setup.standardGas.status,"schema_unavailable");assert.equal(d.setup.standardGas.paymentAuthorized,false);assert.ok(!seen.some(x=>x.sql.includes("SELECT state,gas_wallet")));});
