import test from "node:test";
import assert from "node:assert/strict";
import {localReconciliationEnabled,reconcileKnownLocalPayment} from "./local-reconciliation-worker.mjs";
const jobId="10000000-0000-4000-8000-000000000001",owner="0x"+"11".repeat(20),original="0x"+"aa".repeat(32),replacement="0x"+"bb".repeat(32);
function fixture(){
 const env={LOCAL_SETTLEMENT_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",LOCAL_SETTLEMENT_TEST_JOB_ID:jobId,ROBINHOOD_SETTLEMENT_RELEASE:"false",NATIVE_SETTLEMENT_EXECUTION_ENABLED:"false"};
 const row={job_id:jobId,owner,tx_hash:replacement,recovery_hash:original},calls=[],reports=[];
 const pool={query:async(sql,args)=>{assert.match(sql,/j.status='pending'/);assert.deepEqual(args,[jobId]);return {rows:[row]};}};
 const provider={},vault={};
 const args={pool,provider,vault,env,reconcile:async(input)=>{calls.push(input);return {status:"pending",paymentConfirmed:false};},report:m=>reports.push(m)};
 return {args,calls,row,reports};
}
test("local reconciliation is disabled outside the single isolated pilot",async()=>{const f=fixture();assert.equal(localReconciliationEnabled({}),false);for(const change of [{LOCAL_SETTLEMENT_PILOT_ENABLED:"false"},{ROBINHOOD_SETTLEMENT_RELEASE:"true"},{NATIVE_SETTLEMENT_EXECUTION_ENABLED:"true"},{LOCAL_SETTLEMENT_TEST_JOB_ID:"invalid"}]){const result=await reconcileKnownLocalPayment({...f.args,env:{...f.args.env,...change},pool:{query:()=>{throw Error("must not query");}}});assert.equal(result.status,"disabled");}assert.equal(f.calls.length,0);});
test("checks persisted candidates with exact owner and no signing dependencies",async()=>{const f=fixture();const result=await reconcileKnownLocalPayment(f.args);assert.deepEqual(result,{status:"unresolved",checked:2});assert.deepEqual(f.calls.map(x=>x.hash),[replacement,original]);assert.ok(f.calls.every(x=>x.jobId===jobId&&x.sessionOwner===owner&&x.provider===f.args.provider&&!x.signer));});
test("stops when canonical winner is confirmed",async()=>{const f=fixture();f.args.reconcile=async x=>{f.calls.push(x);return {status:"confirmed",paymentConfirmed:true};};assert.deepEqual(await reconcileKnownLocalPayment(f.args),{status:"confirmed",checked:1});});
test("checks original if replacement is unavailable",async()=>{const f=fixture();f.args.reconcile=async x=>{f.calls.push(x);if(x.hash===replacement)throw Error("private SQL detail");return {status:"confirmed",paymentConfirmed:true};};assert.deepEqual(await reconcileKnownLocalPayment(f.args),{status:"confirmed",checked:2});assert.doesNotMatch(f.reports.join(" "),/private SQL/);});
test("ignores missing hashes and deduplicates persisted candidates",async()=>{const f=fixture();f.row.tx_hash=original;assert.equal((await reconcileKnownLocalPayment(f.args)).checked,1);f.row.tx_hash=null;f.row.recovery_hash=null;assert.equal((await reconcileKnownLocalPayment(f.args)).checked,0);});
