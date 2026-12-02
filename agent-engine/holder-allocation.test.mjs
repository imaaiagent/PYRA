import test from "node:test";
import assert from "node:assert/strict";
import {previewAllocation} from "./holder-allocation.mjs";
const a="0x"+"1".repeat(40),b="0x"+"2".repeat(40);
test("proportional allocation conserves budget",()=>{const r=previewAllocation("101",[{address:a,balanceWei:"1"},{address:b,balanceWei:"3"}]);assert.deepEqual(r.allocations.map(x=>x.amountWei),["25","75"]);assert.equal(r.remainderWei,"1");assert.equal(r.paymentAuthorized,false);assert.equal(r.snapshotVerified,false);});
test("reject duplicate addresses",()=>assert.throws(()=>previewAllocation("100",[{address:a,balanceWei:"1"},{address:a,balanceWei:"2"}])));
test("reject zero supply",()=>assert.throws(()=>previewAllocation("100",[{address:a,balanceWei:"0"}])));
test("reject zero budget",()=>assert.throws(()=>previewAllocation("0",[{address:a,balanceWei:"1"}])));
test("reject zero address",()=>assert.throws(()=>previewAllocation("100",[{address:"0x"+"0".repeat(40),balanceWei:"1"}])));
