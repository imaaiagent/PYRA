import test from "node:test";
import assert from "node:assert/strict";
import {settlementRejectionReason} from "./settlement-approval.mjs";
test("settlement diagnostic maps known refusals without raw RPC data",()=>{
 for(const [message,reason] of [["Settlement budget exceeded","budget_exceeded"],["Settlement disabled or expired","consent_disabled_or_expired"],["External result binding mismatch","result_binding_mismatch"],["Operator gas insufficient","operator_gas_insufficient"],["Canonical block mismatch","canonical_block_mismatch"]])assert.equal(settlementRejectionReason(Error(message)),reason);
 assert.equal(settlementRejectionReason({message:"sensitive RPC payload",code:"CALL_EXCEPTION"}),"contract_call_reverted");
 assert.equal(settlementRejectionReason({message:"sensitive endpoint",code:"TIMEOUT"}),"rpc_unavailable");
 assert.equal(settlementRejectionReason(Error("secret value")),"unknown");
});
