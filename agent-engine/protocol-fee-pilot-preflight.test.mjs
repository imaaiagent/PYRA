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

import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {readFileSync} from "node:fs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const url="postgresql://fixture@postgres-f-so.railway.internal/railway";
const env={VERION_PROTOCOL_FEE_IDENTITY_PREVIEW_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",VERION_PROTOCOL_FEE_TEST_JOB_ID:target.jobId,ROBINHOOD_DATABASE_URL:url,VERION_PROTOCOL_FEE_WALLET_ADDRESS:target.feeWalletAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury};
test("identity preview flag never enables execution preflight; unsafe flags and changed identity block before external reads",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected external access")};
 const args={pool:{options:{connectionString:url},connect:fail},provider:{getNetwork:fail},fetchImpl:fail};
 const blocked=await preflightFeePilot({...args,env});assert.equal(blocked.stage,"configuration");
 for(const patch of [{VERION_PROTOCOL_FEE_IDENTITY_PREVIEW_ENABLED:"false"},{STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED:"true"},{VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED:"true"},{STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED:"true"},{VERION_PROTOCOL_FEE_TEST_JOB_ID:"wrong"},{VERION_PROTOCOL_FEE_WALLET_ADDRESS:d.router},{STANDARD_PRIVY_CREDENTIAL_SCOPE:"full_access"}]){
 const r=await preflightFeePilot({...args,identityOnly:true,env:{...env,...patch}});assert.equal(r.stage,"configuration");assert.equal(r.paymentAuthorized,false);assert.equal(r.broadcast,false);assert.equal(r.providerEnforcementVerified,false);
 }
 assert.equal(calls,0);
 const r=await preflightFeePilot({...args,identityOnly:true,env});assert.equal(r.stage,"contract");assert.equal(calls,1);
});
