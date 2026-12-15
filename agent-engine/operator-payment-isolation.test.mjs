import test from "node:test";
import assert from "node:assert/strict";
import {assertFreshOperatorPayment,assertFreshNonce} from "./operator-payment-isolation.mjs";
const operator="0x"+"11".repeat(20);
function fixture(){
 const state={conflicts:{cross_agent:false,unresolved:false},binding:{conflict:false},nonces:{latest:5,pending:5},calls:[]};
 const client={query:async(sql,args)=>{state.calls.push(sql);assert.deepEqual(args,[operator,"2"]);assert.match(sql,/^SELECT/);return {rows:[sql.includes("signer_provision_requests")?state.binding:state.conflicts]};}};
 const provider={getTransactionCount:async(op,tag)=>{assert.equal(op,operator);return state.nonces[tag];}};
 return {state,args:{client,provider,agentId:"2",operator}};
}
test("fresh staging uses only the confirmed next operator nonce",async()=>{const f=fixture();assert.equal(await assertFreshOperatorPayment(f.args),5);assert.equal(assertFreshNonce(5,"4"),5);assert.equal(assertFreshNonce(0,null),0);});
test("block shared operator, unresolved payment, registry mismatch and ambiguous database result",async()=>{for(const [change,pattern] of [[s=>s.conflicts={cross_agent:true,unresolved:true},/Cross-agent/],[s=>s.conflicts={cross_agent:false,unresolved:true},/unresolved settlement/],[s=>s.binding={conflict:true},/registry conflict/],[s=>s.binding={},/registry conflict/],[s=>s.conflicts={},/unavailable/]]){const f=fixture();change(f.state);f.args.provider.getTransactionCount=async()=>assert.fail("nonce must not be read after conflict");await assert.rejects(assertFreshOperatorPayment(f.args),pattern);}});
test("pending, inconsistent and invalid RPC nonce fail closed; historical nonce cannot be skipped",async()=>{for(const nonces of [{latest:5,pending:6},{latest:5,pending:4},{latest:-1,pending:-1},{latest:NaN,pending:NaN}]){const f=fixture();f.state.nonces=nonces;await assert.rejects(assertFreshOperatorPayment(f.args),/nonce unresolved/);}for(const n of ["5","6","-1","invalid"])assert.throws(()=>assertFreshNonce(5,n),/nonce unresolved/);});
