import test from "node:test";
import assert from "node:assert/strict";
import {runBackgroundDiscovery,readBackgroundDiscovery} from "./background-job-discovery.mjs";
const owner="0x"+"11".repeat(20),now=Date.now();
function fixture(){
 const state={queries:[],rows:Array.from({length:5},(_,i)=>({agent_id:String(i+1),owner,config:{enabled:true},runtime_revision:"123",capability_revision:1})),scans:[]};
 const pool={query:async(sql,args)=>{state.queries.push({sql,args});if(sql.startsWith("SELECT p.agent_id"))return {rows:state.rows};assert.match(sql,/^INSERT INTO nevo_robinhood.owner_discovery_snapshots/);assert.match(sql,/p.signature_expiry=\$3 AND c.revision=\$4/);assert.match(sql,/checked_at<excluded.checked_at/);return {rowCount:1};}};
 const args={pool,provider:{getNetwork:async()=>({chainId:4663n})},vault:{},env:{BACKGROUND_JOB_DISCOVERY_ENABLED:"true"},now,scan:async({agentId})=>{state.scans.push(agentId);if(agentId==="2")throw Error("RPC");return {agentId,status:"matches_found",candidates:[{}],biddingAuthorized:false,paymentAuthorized:false};}};
 return {args,state};
}
test("disabled by default, no DB or RPC access",async()=>{const f=fixture();f.args.env={};f.args.provider={};assert.equal((await runBackgroundDiscovery(f.args)).status,"disabled");assert.equal(f.state.queries.length,0);});
test("bounded page, failures isolated, current owner revisions required, no financial writes",async()=>{const f=fixture(),r=await runBackgroundDiscovery(f.args);assert.deepEqual(f.state.scans,["1","2","3","4","5"]);assert.equal(r.nextCursor,"5");assert.equal(r.recorded,4);assert.equal(r.failed,1);assert.equal(r.paymentAuthorized,false);assert.equal(r.biddingAuthorized,false);assert.deepEqual(f.state.queries[1].args,["1",owner,"123",1,now,1]);f.state.rows=[];assert.equal((await runBackgroundDiscovery({...f.args,cursor:r.nextCursor})).nextCursor,"0");});
test("reject wrong chain and never store a result with execution authority",async()=>{const f=fixture();await assert.rejects(runBackgroundDiscovery({...f.args,provider:{getNetwork:async()=>({chainId:1n})}}),/Invalid discovery/);f.args.scan=async({agentId})=>({agentId,status:"matches_found",candidates:[{}],paymentAuthorized:true,biddingAuthorized:false});assert.equal((await runBackgroundDiscovery(f.args)).recorded,0);});
test("snapshot read is owner and configuration revision scoped",async()=>{const pool={query:async(sql,args)=>{assert.match(sql,/s.owner=\$2/);assert.match(sql,/p.signature_expiry=s.runtime_revision/);assert.match(sql,/c.revision=s.capability_revision/);assert.deepEqual(args,["1",owner]);return {rows:[{checked_at:new Date(now),candidate_count:2}]};}};const r=await readBackgroundDiscovery(pool,"1",owner);assert.equal(r.candidateCount,2);assert.equal(r.paymentAuthorized,false);});
