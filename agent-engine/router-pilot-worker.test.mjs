import test from "node:test";
import assert from "node:assert/strict";
import {assertRouterPilot,runRouterIssuerOnce,prepareRouterRelay,runRouterRecoveryOnce} from "./router-pilot-worker.mjs";
const job="10000000-0000-4000-8000-000000001111",owner="0x1111111111111111111111111111111111111111";
const env={ROUTER_INTENT_PILOT_ENABLED:"true",ROUTER_VOUCHER_ISSUER_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",SETTLEMENT_PAUSED:"true",ROUTER_TEST_JOB_ID:job,ROUTER_TEST_PAYER_AGENT_ID:"1",EXTERNAL_AGENT_PILOT_OWNERS:owner,ROUTER_TEST_OWNER:owner};
test("workers default off without accessing RPC, database or signer",async()=>{
 for(const fn of [runRouterIssuerOnce,prepareRouterRelay,runRouterRecoveryOnce])assert.deepEqual(await fn({env:{}}),{status:"disabled"});
});
test("exact job and owner, legacy paths paused",()=>{
 assert.doesNotThrow(()=>assertRouterPilot(env,job,owner));
 for(const patch of [{SETTLEMENT_PAUSED:"false"},{PAYMENT_EXECUTION_ENABLED:"true"},{NATIVE_AUTONOMOUS_EXECUTION_ENABLED:"true"},{ROUTER_TEST_JOB_ID:"other"},{EXTERNAL_AGENT_PILOT_OWNERS:""},{ROUTER_TEST_PAYER_AGENT_ID:"0"}])assert.throws(()=>assertRouterPilot({...env,...patch},job,owner));
});
test("relayer rejects owner or verifier before RPC",async()=>{
 const e={...env,ROUTER_RELAYER_WORKER_ENABLED:"true",ROUTER_RELAYER_ADDRESS:owner,ROUTER_VERIFIER_ADDRESS:"0x2222222222222222222222222222222222222222"};
 await assert.rejects(prepareRouterRelay({env:e,relayerAddress:owner}),/identity/);
});
test("issuer rejects unexpected signer before RPC",async()=>{
 await assert.rejects(runRouterIssuerOnce({env:{...env,ROUTER_ISSUER_WORKER_ENABLED:"true",ROUTER_VERIFIER_ADDRESS:"0x2222222222222222222222222222222222222222"},issuer:{getAddress:async()=>owner}}),/identity/);
});
