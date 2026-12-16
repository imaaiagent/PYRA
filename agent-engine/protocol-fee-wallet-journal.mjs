import {getAddress} from "ethers";
import {normalizeFeeIdentity,verifyFeeWalletReview,probeFeeWalletIdentity} from "./protocol-fee-wallet-binding.mjs";
import {readSettlementIdentity} from "./standard-settlement-identity.mjs";
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false};
const deny=()=>Error("Fee identity journal rejected");
const addr=x=>getAddress(x).toLowerCase();
const legacyFrom=b=>({walletId:b.walletId,policyId:b.policyId,signerId:b.signerId,gasWallet:addr(b.gasWallet)});
// Historical signature verification uses the immutable review time, not the
// current time. Active use additionally needs a fresh provider snapshot.
export async function readJournaledFeeIdentity({client,jobId}){
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE job_id=$1",[jobId]);
 if(!r)return null;
 const b=normalizeFeeIdentity(r.binding,r.legacy_identity);
 const proof=verifyFeeWalletReview({binding:b,legacy:r.legacy_identity,signature:r.owner_signature,now:Number(r.reviewed_at),expiresAt:Number(r.expires_at)});
 if(b.jobId!==jobId||String(r.agent_id)!==b.agentId||proof.reviewDigest!==r.review_digest)throw deny();
 return {binding:b,legacy:r.legacy_identity,reviewDigest:r.review_digest,reviewedAt:Number(r.reviewed_at),expiresAt:Number(r.expires_at),...closed};
}
// Private, paused review-only operation; not exposed to a browser or worker.
// Caller identity must come from authenticated server session.
export async function saveFeeWalletIdentity({pool,provider,binding,sessionOwner,expiresAt,signature,env=process.env,fetchImpl=globalThis.fetch}){
 if(env.VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED!=="true"||env.VERION_PROTOCOL_FEE_WALLET_JOURNAL_ACK!=="identity-review-only-v1"||env.SETTLEMENT_PAUSED!=="true"||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||binding?.jobId!==env.VERION_PROTOCOL_FEE_TEST_JOB_ID||addr(sessionOwner)!==addr(env.ROUTER_TEST_OWNER))throw deny();
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[j]}=await c.query("SELECT id,payer_agent::text,reward_wei::text,status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[binding.jobId]);
 if(!j||j.status!=="pending"||j.payer_agent!==binding.agentId||j.reward_wei!==binding.rewardWei)throw deny();
 const previous=await readSettlementIdentity({client:c,agentId:j.payer_agent});
 if(previous?.provider!=="privy"||addr(previous.owner)!==addr(sessionOwner)||addr(binding.owner)!==addr(sessionOwner))throw deny();
 const legacy=legacyFrom(previous),b=normalizeFeeIdentity(binding,legacy);
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.timestamp)||!Number.isSafeInteger(head.number))throw deny();
 const proof=verifyFeeWalletReview({binding:b,legacy,expiresAt,signature,now:head.timestamp});
 const probe=await probeFeeWalletIdentity({binding:b,legacy,provider,env,fetchImpl});
 if(probe.status!=="fee_wallet_identity_observed"||!probe.snapshotsMatch)throw deny();
 const latest=await provider.getBlock("latest");
 if(!latest?.hash||!Number.isSafeInteger(latest.timestamp)||latest.timestamp<head.timestamp||latest.timestamp>=expiresAt||(await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
 const fresh=verifyFeeWalletReview({binding:b,legacy,expiresAt,signature,now:latest.timestamp});
 if(fresh.reviewDigest!==proof.reviewDigest)throw deny();
 await c.query("INSERT INTO nevo_robinhood.protocol_fee_wallet_reviews(job_id,agent_id,binding,legacy_identity,review_digest,owner_signature,reviewed_at,expires_at,provider_block) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",[b.jobId,b.agentId,b,legacy,proof.reviewDigest,signature.toLowerCase(),latest.timestamp,expiresAt,probe.block]);
 await c.query("COMMIT");
 return {...closed,status:"fee_wallet_review_saved",jobId:b.jobId,reviewDigest:proof.reviewDigest};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
