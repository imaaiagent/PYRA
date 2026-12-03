import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {loadSettlementOperators} from "./settlement-operators.mjs";
test("accept dedicated operator keys with or without hexadecimal prefix",()=>{
 const w=Wallet.createRandom();
 for(const key of [w.privateKey,w.privateKey.slice(2)])assert.equal(loadSettlementOperators(JSON.stringify({"2":key})).get("2").address,w.address);
});
test("invalid signer configuration is rejected with sanitized errors",()=>{
 for(const input of ["invalid secret input","{}",'[]','{"2":"not-a-key"}','{"0":"not-a-key"}',JSON.stringify({"2":"0x"+"0".repeat(64)})]){
 assert.throws(()=>loadSettlementOperators(input),{message:/^SETTLEMENT_KEY(?:S)?_[A-Z_]+$/});
 }
});
