import test from "node:test";
import assert from "node:assert/strict";
import {runRouterRuntimeTick,runRouterRelayOnce} from "./router-runtime-pilot.mjs";
test("runtime and broadcaster are default off",async()=>{
 assert.deepEqual(await runRouterRuntimeTick({env:{}}),{status:"disabled"});
 assert.deepEqual(await runRouterRelayOnce({env:{}}),{status:"disabled"});
 assert.deepEqual(await runRouterRelayOnce({env:{ROUTER_BROADCAST_PILOT_ENABLED:"true"}}),{status:"disabled"});
});
test("runtime does not call any signer when subworkers are off",async()=>{
 assert.deepEqual(await runRouterRuntimeTick({env:{ROUTER_RUNTIME_ENABLED:"true"}}),{status:"tick"});
});

import {assertRouterQueueConfig} from "./router-queue-config.mjs";
test("queue signer roles fail closed and reject cross-role key access",()=>{
 const env={ROUTER_RUNTIME_ENABLED:"true",ROUTER_RESTRICTED_PILOT_ACK:"true"};
 assert.doesNotThrow(()=>assertRouterQueueConfig({}));
 assert.doesNotThrow(()=>assertRouterQueueConfig(env));
 assert.doesNotThrow(()=>assertRouterQueueConfig({...env,ROUTER_ISSUER_WORKER_ENABLED:"true"}));
 assert.doesNotThrow(()=>assertRouterQueueConfig({...env,ROUTER_BROADCAST_PILOT_ENABLED:"true",ROUTER_RELAYER_WORKER_ENABLED:"true"}));
 assert.throws(()=>assertRouterQueueConfig({...env,ROUTER_ISSUER_WORKER_ENABLED:"true",ROUTER_BROADCAST_PILOT_ENABLED:"true"}),/separate/);
 assert.throws(()=>assertRouterQueueConfig({...env,ROUTER_ISSUER_WORKER_ENABLED:"true",ROUTER_RELAYER_PRIVATE_KEY:"fixture"}),/must not receive/);
 assert.throws(()=>assertRouterQueueConfig({...env,ROUTER_VERIFIER_PRIVATE_KEY:"fixture"}),/Recovery-only/);
 assert.throws(()=>assertRouterQueueConfig({...env,ROUTER_ISSUER_WORKER_ENABLED:"true",ROUTER_RESTRICTED_PILOT_ACK:"false"}),/acknowledgement/);
});

import {assertRouterServiceRole} from "./router-queue-config.mjs";
test("existing worker entrypoints cannot assume the opposite signing role",()=>{
 const env={ROUTER_RUNTIME_ENABLED:"true",ROUTER_RESTRICTED_PILOT_ACK:"true"};
 assert.doesNotThrow(()=>assertRouterServiceRole({...env,ROUTER_ISSUER_WORKER_ENABLED:"true"},"verifier"));
 assert.doesNotThrow(()=>assertRouterServiceRole({...env,ROUTER_RELAYER_WORKER_ENABLED:"true",ROUTER_BROADCAST_PILOT_ENABLED:"true"},"relayer"));
 assert.throws(()=>assertRouterServiceRole({...env,ROUTER_RELAYER_WORKER_ENABLED:"true"},"verifier"),/cannot relay/);
 assert.throws(()=>assertRouterServiceRole({...env,ROUTER_ISSUER_WORKER_ENABLED:"true"},"relayer"),/cannot issue/);
});
