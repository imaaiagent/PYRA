import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {Wallet} from "ethers";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {feeWalletReviewMessage,verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {reviewJournaledFeeExecution} from "./protocol-fee-execution-review.mjs";
const h=n=>"0x"+n.repeat(32);
test("immutable fee wallet journal persists owner proof, rejects duplicate identities and survives restart",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;assert.ok(url);
 const pool=new pg.Pool({connectionString:url,max:2});
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"};
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),legacyGas=Wallet.createRandom();
 const legacy={walletId:"legacy-wallet",policyId:"legacy-policy",signerId:"legacy-signer",gasWallet:legacyGas.address};
 const jobId="81000000-0000-4000-8000-000000000201",otherId="81000000-0000-4000-8000-000000000202";
 const binding={jobId,agentId:"2",owner:owner.address,gasWallet:gas.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:"10000000000000",feeWei:"20000000000",appId:"app",walletId:"fee-wallet",policyId:"fee-policy",signerId:"fee-signer",policyOwnerId:"admin",policyDigest:h("ab"),walletDigest:h("cd")};
 try{
 await initializeRobinhoodSchema(pool,env);
 for(const f of ["protocol-fee-execution-journal.sql","protocol-fee-wallet-reviews.sql"])await pool.query(await readFile(new URL("./"+f,import.meta.url),"utf8"));
 for(const id of [jobId,otherId])await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,2,1,$2,$3)",[id,binding.rewardWei,{type:"chain_snapshot"}]);
 const signed=await owner.signMessage(feeWalletReviewMessage({binding,legacy,expiresAt:1240}));
 const proof=verifyFeeWalletReview({binding,legacy,signature:signed,now:1000,expiresAt:1240});
 const insert="INSERT INTO nevo_robinhood.protocol_fee_wallet_reviews(job_id,agent_id,binding,legacy_identity,review_digest,owner_signature,reviewed_at,expires_at,provider_block) VALUES($1,2,$2,$3,$4,$5,1000,1240,123)";
 await pool.query(insert,[jobId,proof.binding,legacy,proof.reviewDigest,signed.toLowerCase()]);
 const recovered=await readJournaledFeeIdentity({client:pool,jobId});assert.equal(recovered.reviewDigest,proof.reviewDigest);assert.equal(recovered.paymentAuthorized,false);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.protocol_fee_wallet_reviews SET expires_at=1241 WHERE job_id=$1",[jobId]),/immutable/);
 await assert.rejects(pool.query(insert,[otherId,{...proof.binding,jobId:otherId},legacy,h("ee"),signed.toLowerCase()]),/duplicate key/);
 await assert.rejects(reviewJournaledFeeExecution({client:pool,jobId}),/envelope rejected/);
 await initializeRobinhoodSchema(pool,env);
 assert.equal((await readJournaledFeeIdentity({client:pool,jobId})).reviewDigest,proof.reviewDigest);
 }finally{await pool.end();}
});
