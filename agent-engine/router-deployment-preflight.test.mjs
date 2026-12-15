import test from "node:test";
import assert from "node:assert/strict";
import {deploymentPreflight} from "./router-deployment-preflight.mjs";
test("preflight rejects absent pilot configuration without RPC",async()=>{
 await assert.rejects(deploymentPreflight({env:{}}),/pilot disabled/);
});
test("preflight rejects shared signing roles before RPC",async()=>{
 await assert.rejects(deploymentPreflight({env:{ROUTER_RUNTIME_ENABLED:"true",ROUTER_ISSUER_WORKER_ENABLED:"true",ROUTER_BROADCAST_PILOT_ENABLED:"true"}}),/separate security domains/);
});
