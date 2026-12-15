import test from "node:test";
import assert from "node:assert/strict";
import {classifyMissingLocalTransaction,localSettlementError} from "./local-settlement-diagnostics.mjs";
function fixture(latest,pending,receipt=null){return {provider:{getTransactionReceipt:async()=>receipt,getTransactionCount:async(_,tag)=>tag==="latest"?latest:pending},operator:"0x"+"11".repeat(20),nonce:"0",hash:"0x"+"ab".repeat(32)};}
for(const [name,latest,pending,receipt] of [["not_found",0,0,null],["nonce_pending",0,1,null],["nonce_consumed",1,1,null],["receipt_only",1,1,{}]])test(name,async()=>{const r=await classifyMissingLocalTransaction(fixture(latest,pending,receipt));assert.equal(r.status,name);assert.equal(r.paymentConfirmed,false);assert.equal(r.retryAuthorized,false);});
test("inconsistent RPC counts fail closed",async()=>{await assert.rejects(classifyMissingLocalTransaction(fixture(2,1)));});

test("local verification surfaces only recognized safe validation errors",()=>{for(const message of ["Local nonce mismatch","Local gas cap exceeded","Local transaction binding mismatch","Local receipt binding mismatch","Local receipt outside authorized canonical window","Exact payment event required"])assert.equal(localSettlementError(new Error(message)),message);});
test("local verification redacts raw provider and database details",()=>{const error=new Error("private connection string and SQL detail");assert.doesNotMatch(localSettlementError(error),/private|SQL/);error.code="BAD_DATA";assert.equal(localSettlementError(error),"Chain RPC verification unavailable");});
