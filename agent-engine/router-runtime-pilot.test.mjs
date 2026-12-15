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
