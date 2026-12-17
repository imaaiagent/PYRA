import test from "node:test";
import assert from "node:assert/strict";
import {reviewLiveFeeCandidate} from "./protocol-fee-live-review.mjs";
import {readFileSync} from "node:fs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
test("canonical live review is opt-in, exact-job, paused, production DB scoped and never touches a signer",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected access")};
 const url="postgresql://fixture@postgres-f-so.railway.internal/railway";
 const env={VERION_PROTOCOL_FEE_LIVE_REVIEW_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",VERION_PROTOCOL_FEE_TEST_JOB_ID:target.jobId,VERION_PROTOCOL_FEE_WALLET_ADDRESS:target.feeWalletAddress,ROBINHOOD_DATABASE_URL:url};
 const args={pool:{options:{connectionString:url},connect:fail},provider:{getNetwork:fail},fetchImpl:fail,verifierSignature:"0x"+"11".repeat(65)};
 for(const patch of [{VERION_PROTOCOL_FEE_LIVE_REVIEW_ENABLED:"false"},{SETTLEMENT_PAUSED:"false"},{VERION_PROTOCOL_FEE_BROADCAST_ENABLED:"true"},{STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED:"true"},{VERION_PROTOCOL_FEE_TEST_JOB_ID:"other"},{ROBINHOOD_DATABASE_URL:"postgresql://localhost/fixture"},{STANDARD_PRIVY_CREDENTIAL_SCOPE:"full_access"}]){
  const r=await reviewLiveFeeCandidate({...args,env:{...env,...patch}});
  assert.equal(r.status,"disabled");assert.equal(r.paymentAuthorized,false);assert.equal(r.broadcast,false);
 }
 assert.equal(calls,0);
 const r=await reviewLiveFeeCandidate({...args,env:{...env,VERION_PROTOCOL_FEE_WALLET_ADDRESS:"0x"+"22".repeat(20)}});
 assert.equal(r.status,"live_candidate_review_blocked");assert.equal(r.stage,"configuration");assert.equal(calls,0);
 const blocked=await reviewLiveFeeCandidate({...args,env});
 assert.equal(blocked.stage,"contract");assert.equal(blocked.executionReady,false);assert.equal(calls,1);
});
