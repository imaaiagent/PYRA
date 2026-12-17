import test from "node:test";
import assert from "node:assert/strict";
import {classifyFeeRecovery,inspectFeeRecovery} from "./protocol-fee-recovery-inspection.mjs";
const job_id="81000000-0000-4000-8000-000000000201";
const reservation={job_id,deadline:1200},attempt={job_id},hashRecord={job_id,tx_hash:"0x"+"ab".repeat(32)};
const input={settled:false,chainTimestamp:1100};
test("recovery never grants retry or releases reservation, including lost hash after expiry",()=>{
 const cases=[
 [{}, "no_fee_reservation"],
 [{reservation}, "reservation_pending_no_automatic_execution"],
 [{reservation,chainTimestamp:1201},"expired_reservation_locked_manual_review"],
 [{reservation,attempt,chainTimestamp:1300},"attempt_hash_unknown_manual_reconciliation"],
 [{reservation,settled:true},"settled_without_recorded_hash_manual_reconciliation"],
 [{reservation,attempt,hashRecord},"canonical_receipt_review_required"],
 [{reservation,attempt,hashRecord,outcome:{...hashRecord,status:"reverted"}},"reverted_terminal_no_retry"],
 [{reservation,attempt,hashRecord,outcome:{...hashRecord,status:"confirmed"},settled:true},"confirmed_accounting_recheck_required"],
 [{attempt},"recovery_journal_inconsistent"],
 [{reservation,hashRecord},"recovery_journal_inconsistent"],
 [{reservation,attempt,hashRecord,outcome:{...hashRecord,status:"confirmed"}},"recovery_journal_inconsistent"]
 ];
 for(const [fields,status] of cases){
 const r=classifyFeeRecovery({...input,...fields});assert.equal(r.status,status);
 for(const k of ["paymentAuthorized","broadcast","retryAllowed","reservationReleased","accountingUpdated"])assert.equal(r[k],false);
 }
});
test("recovery disabled by default, no RPC or database access",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};
 const r=await inspectFeeRecovery({env:{},provider:{getNetwork:fail},pool:{connect:fail}});
 assert.equal(r.status,"disabled");assert.equal(calls,0);
});
