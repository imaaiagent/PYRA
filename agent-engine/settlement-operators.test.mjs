import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {loadSettlementOperators,loadSettlementOperatorsFromEnv} from "./settlement-operators.mjs";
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
