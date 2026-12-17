import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,createHash} from "node:crypto";
import {Wallet} from "ethers";
import {readFileSync} from "node:fs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {encryptFeeVoucher,decryptFeeVoucher,issueReviewedFeeHandoff} from "./protocol-fee-verifier-handoff.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const h=x=>"0x"+x.repeat(32);
test("fee voucher handoff is encrypted and bound to the exact job, proof, voucher and recipient key",async()=>{
 const verifier=Wallet.createRandom(),other=Wallet.createRandom();
 const keys=generateKeyPairSync("rsa",{modulusLength:3072,publicExponent:65537});
 const publicKey=keys.publicKey.export({type:"spki",format:"pem"}),privateKey=keys.privateKey.export({type:"pkcs8",format:"pem"});
 const typed=routerTypedData({routerAddress:d.router,job:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch:"4",deadline:1180});
 const signature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 const terms={jobId:t.jobId,proofDigest:h("11"),voucherDigest:typed.digest,keyDigest:"0x"+createHash("sha256").update(keys.publicKey.export({type:"spki",format:"der"})).digest("hex")};
 const packet=encryptFeeVoucher({typed,verifier:verifier.address,signature,publicKey,terms});
 assert.equal(Object.hasOwn(packet,"signature"),false);assert.equal(Buffer.from(packet.ciphertext,"base64").length,384);
 const args={typed,verifier:verifier.address,privateKey,terms,packet};
 assert.equal(decryptFeeVoucher(args),signature);
 for(const patch of [{packet:{...packet,proofDigest:h("22")}},{packet:{...packet,ciphertext:Buffer.alloc(384).toString("base64")}},{verifier:other.address},{terms:{...terms,keyDigest:h("33")}},{packet:{...packet,signature}}])assert.throws(()=>decryptFeeVoucher({...args,...patch}));
});
test("verifier issuer has no default execution and refuses fee-runtime credentials",async()=>{
 let calls=0;const fail=()=>{calls++;throw Error("unexpected connection")};
 const url="postgresql://fixture@postgres-f-so.railway.internal/railway";
 const env={VERION_PROTOCOL_FEE_VERIFIER_ENABLED:"true",VERION_PROTOCOL_FEE_VERIFIER_ACK:"exact-fee-voucher-handoff-v1",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_HANDOFF_ROLE:"verifier",VERION_PROTOCOL_FEE_TEST_JOB_ID:t.jobId,ROBINHOOD_DATABASE_URL:url};
 for(const patch of [{VERION_PROTOCOL_FEE_VERIFIER_ENABLED:"false"},{VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY:"placeholder"},{STANDARD_PRIVY_HANDOFF_PRIVATE_KEY:"placeholder"},{VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED:"true"},{STANDARD_PRIVY_HANDOFF_ROLE:"payment"}]){
 const r=await issueReviewedFeeHandoff({pool:{options:{connectionString:url},connect:fail},provider:{getNetwork:fail},env:{...env,...patch}});
 assert.equal(r.status,"disabled");assert.equal(r.broadcast,false);
 }
 assert.equal(calls,0);
});
