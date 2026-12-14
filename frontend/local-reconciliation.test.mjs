import test from "node:test";
import assert from "node:assert/strict";
import {existingPaymentHash,shouldCheckAgain,MAX_RECONCILE_CHECKS} from "./src/local-reconciliation.js";
const owner="0x"+"11".repeat(20),hash="0x"+"ab".repeat(32),jobId="job-1";
const record={prepared:true,prompted:true,paymentConfirmed:false,hash,approval:{jobId,owner}};
test("only existing owner-bound submitted hash is selected",()=>{assert.equal(existingPaymentHash(record,jobId,owner),hash);for(const change of [{prompted:false},{prepared:false},{paymentConfirmed:true},{hash:"bad"},{hash:""},{approval:{jobId:"other",owner}},{approval:{jobId,owner:"0x"+"22".repeat(20)}}])assert.equal(existingPaymentHash({...record,...change},jobId,owner),null);assert.equal(existingPaymentHash(null,jobId,owner),null);});
test("only pending verification can repeat, bounded",()=>{for(const status of ["pending","nonce_pending"])assert.equal(shouldCheckAgain({status,paymentConfirmed:false},1),true);for(const status of ["not_found","nonce_consumed","receipt_only","failed","confirmed","error"])assert.equal(shouldCheckAgain({status,paymentConfirmed:false},1),false);assert.equal(shouldCheckAgain({status:"pending",paymentConfirmed:false},MAX_RECONCILE_CHECKS),false);assert.equal(shouldCheckAgain({status:"pending",paymentConfirmed:true},1),false);});
