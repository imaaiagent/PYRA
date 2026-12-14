import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {loadSettlementOperators,loadSettlementOperatorsFromEnv,inspectSettlementOperators} from "./settlement-operators.mjs";
test("accept dedicated operator keys with or without hexadecimal prefix",()=>{
 const w=Wallet.createRandom();
 for(const key of [w.privateKey,w.privateKey.slice(2)])assert.equal(loadSettlementOperators(JSON.stringify({"2":key})).get("2").address,w.address);
});
test("invalid signer configuration is rejected with sanitized errors",()=>{
 for(const input of ["invalid secret input","{}",'[]','{"2":"not-a-key"}','{"0":"not-a-key"}',JSON.stringify({"2":"0x"+"0".repeat(64)})]){
 assert.throws(()=>loadSettlementOperators(input),{message:/^SETTLEMENT_(?:KEYS?|AGENT_ID)_[A-Z_]+$/});
 }
});

test("direct secret takes precedence over old JSON, accepts trimmed keys, rejects incomplete configuration",()=>{
 const w=Wallet.createRandom(),env={SETTLEMENT_OPERATOR_AGENT_ID:"2",SETTLEMENT_OPERATOR_PRIVATE_KEY:" "+w.privateKey+"\n",SETTLEMENT_OPERATOR_KEYS_JSON:"invalid"};
 assert.equal(loadSettlementOperatorsFromEnv(env).get("2").address,w.address);
 assert.throws(()=>loadSettlementOperatorsFromEnv({...env,SETTLEMENT_OPERATOR_PRIVATE_KEY:undefined}),{message:"SETTLEMENT_SINGLE_OPERATOR_INCOMPLETE"});
 assert.throws(()=>loadSettlementOperatorsFromEnv({...env,SETTLEMENT_OPERATOR_PRIVATE_KEY:w.address}),{message:"SETTLEMENT_KEY_IS_PUBLIC_ADDRESS"});
});

test("signer readiness accepts only dedicated matching funded operator",async()=>{
 const owner=Wallet.createRandom(),op=Wallet.createRandom(),other=Wallet.createRandom();
 const operators=new Map([["2",op],["3",owner],["4",other]]);
 const vault={agents:async id=>({owner:owner.address,operator:op.address})};
 const provider={getBalance:async()=>100n};
 const r=await inspectSettlementOperators({operators,vault,provider});
 assert.deepEqual(r.results,[{agentId:"2",status:"ready"},{agentId:"3",status:"owner_wallet_disallowed"},{agentId:"4",status:"operator_mismatch"}]);assert.deepEqual([...r.eligible.keys()],["2"]);assert.doesNotMatch(JSON.stringify(r.results),/0x/);
});
test("signer readiness rejects shared operators, empty gas and RPC errors",async()=>{
 const owner=Wallet.createRandom(),op=Wallet.createRandom();
 const vault={agents:async()=>({owner:owner.address,operator:op.address})};
 const shared=await inspectSettlementOperators({operators:new Map([["2",op],["3",op]]),vault,provider:{getBalance:async()=>1n}});
 assert.equal(shared.eligible.size,0);assert.ok(shared.results.every(x=>x.status==="shared_operator"));
 const operators=new Map([["2",op]]);
 for(const [getBalance,status] of [[async()=>0n,"no_operator_gas"],[async()=>{throw Error("sensitive rpc error");},"unavailable"]]){const r=await inspectSettlementOperators({operators,vault,provider:{getBalance}});assert.equal(r.eligible.size,0);assert.equal(r.results[0].status,status);}
});
