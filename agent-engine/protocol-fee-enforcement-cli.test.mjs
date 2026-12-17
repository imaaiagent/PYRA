import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync} from "node:crypto";
import {inspectFeeEnforcementCredentials,runFeeEnforcementCommand} from "./protocol-fee-enforcement-cli.mjs";
const key=()=>generateKeyPairSync("ec",{namedCurve:"prime256v1"}).privateKey.export({format:"der",type:"pkcs8"}).toString("base64");
test("credential readiness detects identical keys even with alternate prefix and never returns secret values",()=>{
 const fee=key(),legacy=key(),env={SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET:"fixture-secret",VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY:fee,STANDARD_PRIVY_RUNTIME_AUTH_KEY:legacy};
 const r=inspectFeeEnforcementCredentials(env);
 assert.equal(r.status,"fee_probe_credentials_present_unverified");
 assert.equal(r.providerSignerKeyMatchVerified,false);assert.equal(r.broadcast,false);
 assert.ok(!JSON.stringify(r).includes(fee));assert.ok(!JSON.stringify(r).includes("fixture-secret"));
 for(const p of [{STANDARD_PRIVY_RUNTIME_AUTH_KEY:"wallet-auth:"+fee},{STANDARD_PRIVY_POLICY_ADMIN_AUTH_KEY:"wallet-auth:"+fee},{VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY:"invalid"},{VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET:""},{VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED:"true"}])assert.equal(inspectFeeEnforcementCredentials({...env,...p}).status,"fee_probe_credentials_blocked");
});
test("operator CLI never opens package or network when disabled, wrong database, or broadcast active",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected external access")};
 const url="postgresql://fixture@postgres-f-so.railway.internal/railway";
 const env={SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",ROBINHOOD_DATABASE_URL:url};
 const a={pool:{options:{connectionString:url},connect:fail},provider:{getNetwork:fail},readPackageImpl:fail};
 for(const [args,patch] of [[["verify-owner","p"],{}],[["synthetic-probe","p","a"],{}],[["synthetic-probe","p","a"],{VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED:"true",VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ACK:"unfunded-intrinsic-invalid-only-v1"}],[["verify-owner","p"],{VERION_PROTOCOL_FEE_OWNER_REVIEW_VERIFY_ENABLED:"true",VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"}],[["verify-owner","p"],{VERION_PROTOCOL_FEE_OWNER_REVIEW_VERIFY_ENABLED:"true",ROBINHOOD_DATABASE_URL:"postgresql://localhost/fixture"}],[["unknown"],{}]])await assert.rejects(runFeeEnforcementCommand({...a,args,env:{...env,...patch}}),/operator command blocked/);
 const r=await runFeeEnforcementCommand({...a,args:["inspect-credentials"],env});assert.equal(r.status,"fee_probe_credentials_blocked");assert.equal(calls,0);
});
