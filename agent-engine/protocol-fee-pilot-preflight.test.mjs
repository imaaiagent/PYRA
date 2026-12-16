import test from "node:test";
import assert from "node:assert/strict";
import {preflightFeePilot} from "./protocol-fee-pilot-preflight.mjs";
test("pilot preflight defaults to disabled and makes no external calls",async()=>{
 let calls=0;
 const fail=()=>{calls++;throw Error("unexpected external access");};
 const result=await preflightFeePilot({env:{},pool:{connect:fail},provider:{getNetwork:fail},fetchImpl:fail});
 assert.equal(result.status,"pilot_preflight_blocked");assert.equal(result.stage,"configuration");assert.equal(result.broadcast,false);assert.equal(result.paymentAuthorized,false);assert.equal(calls,0);
});
test("preflight refuses active fee broadcasting even with explicit diagnostic flag",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected external access");};
 const result=await preflightFeePilot({env:{VERION_PROTOCOL_FEE_PREFLIGHT_ENABLED:"true",VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only"},pool:{connect:fail},provider:{getNetwork:fail},fetchImpl:fail});
 assert.equal(result.status,"pilot_preflight_blocked");assert.equal(result.broadcast,false);assert.equal(calls,0);
});
