import test from "node:test";
import assert from "node:assert/strict";
import {readNativePilotReceipt} from "./native-pilot-receipt.mjs";
const id="bbbafd5c-53e8-4c2b-bf57-b75246bf388d",hash="0x"+"ab".repeat(32);
const env={NATIVE_AUTONOMOUS_TEST_JOB_ID:id,NATIVE_AUTONOMOUS_PAYER_AGENT_ID:"2"};
function fixture({confirmations=12,proof="confirmed",hashPresent=true,receiptPresent=true,dbStatus="confirmed",receiptStatus=1}={}){
 const row={id,payer_agent:"2",worker_agent:"1",reward_wei:"10000000000000",job_status:"completed",payment_status:dbStatus,tx_hash:hashPresent?hash:null,nonce:2};
 return {env,pool:{query:async(sql,args)=>{assert.match(sql,/^SELECT /);assert.deepEqual(args,[id,"2"]);return {rows:[row]};}},provider:{getTransactionReceipt:async h=>{assert.equal(h,hash);return receiptPresent?{status:receiptStatus,blockNumber:100,fee:300n,confirmations:async()=>confirmations}:null;}},reconcile:async(_,p)=>{assert.deepEqual(p,{hash,from:"2",to:"1",amount:"10000000000000"});return {status:proof,block:100};}};
}
test("exact receipt requires matching vault event and 12 confirmations",async()=>{assert.equal((await readNativePilotReceipt(fixture())).status,"receipt_verified");assert.equal((await readNativePilotReceipt(fixture({confirmations:11}))).status,"receipt_unconfirmed");assert.equal((await readNativePilotReceipt(fixture({proof:"uncertain"}))).status,"receipt_unconfirmed");});
test("read-only receipt distinguishes missing hash, missing receipt and failed payment",async()=>{assert.equal((await readNativePilotReceipt(fixture({hashPresent:false}))).status,"no_persisted_payment");assert.equal((await readNativePilotReceipt(fixture({receiptPresent:false}))).status,"receipt_unavailable");assert.equal((await readNativePilotReceipt(fixture({receiptStatus:0,proof:"failed"}))).status,"receipt_failed");});
