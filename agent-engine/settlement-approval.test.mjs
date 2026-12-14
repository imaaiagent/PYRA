import test from "node:test";
import assert from "node:assert/strict";
import {settlementRejectionReason,autonomousApprovalEnabled,approveSettlement,runSettlementApprovals} from "./settlement-approval.mjs";
test("settlement diagnostic maps known refusals without raw RPC data",()=>{
 for(const [message,reason] of [["Settlement budget exceeded","budget_exceeded"],["Settlement disabled or expired","consent_disabled_or_expired"],["External result binding mismatch","result_binding_mismatch"],["Operator gas insufficient","operator_gas_insufficient"],["Canonical block mismatch","canonical_block_mismatch"]])assert.equal(settlementRejectionReason(Error(message)),reason);
 assert.equal(settlementRejectionReason({message:"sensitive RPC payload",code:"CALL_EXCEPTION"}),"contract_call_reverted");
 assert.equal(settlementRejectionReason({message:"sensitive endpoint",code:"TIMEOUT"}),"rpc_unavailable");
 assert.equal(settlementRejectionReason(Error("secret value")),"unknown");
});

const enabled={ROBINHOOD_SETTLEMENT_RELEASE:"true",SETTLEMENT_AUTO_APPROVAL_ENABLED:"true",SETTLEMENT_EXECUTION_ENABLED:"true",SETTLEMENT_POLICY_ENABLED:"true",SETTLEMENT_PAUSED:"false",EXTERNAL_AGENT_ACCESS_MODE:"pilot"};
test("autonomous approval requires every explicit release and policy flag",()=>{assert.equal(autonomousApprovalEnabled(enabled),true);for(const key of Object.keys(enabled)){const env={...enabled};delete env[key];assert.equal(autonomousApprovalEnabled(env),false,key);}assert.equal(autonomousApprovalEnabled({...enabled,NATIVE_SETTLEMENT_EXECUTION_ENABLED:"true"}),false);assert.equal(autonomousApprovalEnabled({...enabled,LOCAL_SETTLEMENT_PILOT_ENABLED:"true"}),false);});
test("disabled automatic approval does not access database or RPC",async()=>{assert.equal(await approveSettlement({env:{}}),false);assert.equal(await runSettlementApprovals({env:{}}),0);});
test("auto approval queue excludes jobs reserved for native or local settlement",async()=>{const pool={query:async sql=>{assert.match(sql,/NOT EXISTS\(SELECT 1 FROM nevo_robinhood.native_settlement_reservations/);assert.match(sql,/NOT EXISTS\(SELECT 1 FROM nevo_robinhood.local_settlement_attempts/);return {rows:[]};}};assert.equal(await runSettlementApprovals({pool,env:enabled}),0);});

import {settlementExecutionEnabled,revalidateSettlement} from "./settlement-execution.mjs";
test("delegated execution fails closed with missing release, pause or policy flags",async()=>{assert.equal(settlementExecutionEnabled(enabled),true);for(const key of Object.keys(enabled).filter(k=>k!=="SETTLEMENT_AUTO_APPROVAL_ENABLED")){const env={...enabled};delete env[key];assert.equal(settlementExecutionEnabled(env),false,key);await assert.rejects(revalidateSettlement({env}),/execution unavailable/);}for(const flags of [{LOCAL_SETTLEMENT_PILOT_ENABLED:"true"},{NATIVE_SETTLEMENT_EXECUTION_ENABLED:"true"},{SETTLEMENT_PAUSED:"true"}]){const env={...enabled,...flags};assert.equal(settlementExecutionEnabled(env),false);await assert.rejects(revalidateSettlement({env}),/execution unavailable/);}});
test("turning off auto-approval does not itself revoke existing delegated reservations",()=>{const env={...enabled,SETTLEMENT_AUTO_APPROVAL_ENABLED:"false"};assert.equal(autonomousApprovalEnabled(env),false);assert.equal(settlementExecutionEnabled(env),true);});
