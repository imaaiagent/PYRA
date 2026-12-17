import {getAddress} from "ethers";
import {isDeepStrictEqual} from "node:util";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {readSettlementIdentity} from "./standard-settlement-identity.mjs";
import {probeFeeWalletIdentity,verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {prepareRouterCandidate} from "./router-settlement.mjs";
import {observeFeeRewardBudget} from "./protocol-fee-reward-budget.mjs";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
const addr=x=>getAddress(x).toLowerCase();
const deny=()=>Error("Fee reservation blocked");
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,retryAllowed:false};
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED"];
// Pure preparation for atomic review + reservation. The caller must provide
// the canonical legacy identity, not an untrusted package's claimed identity.
export function prepareAtomicFeeIdentity({job,previous,sessionOwner,ownerReview,now}){
 const legacy={walletId:previous?.walletId,policyId:previous?.policyId,signerId:previous?.signerId,gasWallet:addr(previous?.gasWallet)};
 if(!ownerReview||Object.keys(ownerReview).sort().join(",")!=="binding,expiresAt,legacy,signature"||previous?.provider!=="privy"||addr(previous.owner)!==addr(sessionOwner)||!isDeepStrictEqual(ownerReview.legacy,legacy))throw deny();
 const b=ownerReview.binding;
 if(!b||b.jobId!==job.id||b.agentId!==job.payer_agent||b.rewardWei!==job.reward_wei||addr(b.owner)!==addr(sessionOwner)||b.appId!==previous.appId||b.policyOwnerId!==previous.policyOwnerId)throw deny();
 const proof=verifyFeeWalletReview({binding:b,legacy,expiresAt:ownerReview.expiresAt,signature:ownerReview.signature,now});
 return {binding:proof.binding,legacy,reviewDigest:proof.reviewDigest,reviewedAt:now,expiresAt:ownerReview.expiresAt};
}
// Internal persistence helper, called ONLY inside the candidate's existing
// transaction after canonical checks, owner proofs and common lock.
// A savepoint prevents a failed second insert leaving a partial pair even if
// an internal caller catches the error. It grants no execution capability.
export async function writeFeeReservationRecords({client,reviewValues,reservationValues}){
 if(!Array.isArray(reservationValues)||reservationValues.length!==17||
  (reviewValues!==undefined&&(!Array.isArray(reviewValues)||reviewValues.length!==9||reviewValues[0]!==reservationValues[0])))throw deny();
 await client.query("SAVEPOINT fee_reservation_pair");
 try{
  if(reviewValues!==undefined)await client.query("INSERT INTO nevo_robinhood.protocol_fee_wallet_reviews(job_id,agent_id,binding,legacy_identity,review_digest,owner_signature,reviewed_at,expires_at,provider_block) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",reviewValues);
  await client.query("INSERT INTO nevo_robinhood.protocol_fee_reservations(job_id,proof_digest,voucher_digest,evidence_digest,consent,fee_terms,owner_signature,epoch,gas_wallet,policy_digest,wallet_digest,reward_wei,fee_wei,max_gas_wei,max_total_wei,reserved_at,deadline) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)",reservationValues);
  await client.query("RELEASE SAVEPOINT fee_reservation_pair");
 }catch(e){
  await client.query("ROLLBACK TO SAVEPOINT fee_reservation_pair");
  await client.query("RELEASE SAVEPOINT fee_reservation_pair");
  throw e;
 }
}
// Internal candidate; not called by production startup, a browser endpoint or a live worker.
// Reservation is immutable and may block the job indefinitely: do not enable before
// a separately reviewed recovery plan, provider enforcement and deployment approval.
export async function reserveReviewedFeeJob({pool,provider,sessionOwner,jobId,consent,feeTerms,ownerSignature,epoch,evidenceDigest,deadline,ownerReview,env=process.env,fetchImpl=globalThis.fetch}={}){
 if(env.VERION_PROTOCOL_FEE_RESERVATION_ENABLED!=="true"||env.VERION_PROTOCOL_FEE_RESERVATION_ACK!=="immutable-reservation-review-v1"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||jobId!==env.VERION_PROTOCOL_FEE_TEST_JOB_ID||jobId!==consent?.jobId||addr(sessionOwner)!==addr(env.ROUTER_TEST_OWNER)||!Number.isSafeInteger(deadline))throw deny();
 if(ownerReview!==undefined&&(env.VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED!=="true"||env.VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ACK!=="exact-job-review-and-reservation-v1"||env.VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED==="true"))throw deny();
 await verifyFeeRouteRelease(provider);
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[j]}=await c.query("SELECT id,payer_agent::text,worker_agent::text,reward_wei::text,status,approval_signature,result FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
 if(!j||j.status!=="pending"||j.approval_signature!==null||j.payer_agent!==consent.payer||j.worker_agent!==consent.worker||j.reward_wei!==consent.rewardWei||"0x"+j.result?.digest!==evidenceDigest)throw deny();
 const stored=await readJournaledFeeIdentity({client:c,jobId});
 const previous=await readSettlementIdentity({client:c,agentId:j.payer_agent});
 let identity=stored;
 if(ownerReview!==undefined){
  if(stored)throw deny();
  const initial=await provider.getBlock("latest");
  if(!initial?.hash||!Number.isSafeInteger(initial.timestamp)||!Number.isSafeInteger(initial.number))throw deny();
  identity=prepareAtomicFeeIdentity({job:j,previous,sessionOwner,ownerReview,now:initial.timestamp});
 }
 if(!identity||identity.binding.agentId!==j.payer_agent||identity.binding.rewardWei!==j.reward_wei||addr(identity.binding.owner)!==addr(sessionOwner))throw deny();
 if(previous?.provider!=="privy"||addr(previous.owner)!==addr(sessionOwner)||previous.walletId!==identity.legacy.walletId||previous.policyId!==identity.legacy.policyId||previous.signerId!==identity.legacy.signerId||addr(previous.gasWallet)!==addr(identity.legacy.gasWallet))throw deny();
 const {rows:[exists]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1) AS reserved",[jobId]);
 if(exists.reserved!==false)throw deny();
 const candidate=await prepareRouterCandidate({pool:c,provider,routerAddress:d.router,routerCodeHash:d.routerCodeHash,vaultAddress:d.vault,jobId,sessionOwner,deadline});
 const m=candidate.typed.message;
 if(m.epoch!==epoch||m.payer!==consent.payer||m.worker!==consent.worker||m.reward!==consent.rewardWei||m.evidenceDigest!==evidenceDigest||addr(candidate.verifier)!==addr(consent.verifier))throw deny();
 const budget=await observeFeeRewardBudget({provider,candidate});
 if(budget.status!=="reward_budget_observed")throw deny();
 const snapshot=await probeFeeWalletIdentity({binding:identity.binding,legacy:identity.legacy,provider,env,fetchImpl});
 if(snapshot.status!=="fee_wallet_identity_observed"||!snapshot.snapshotsMatch)throw deny();
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.timestamp)||head.timestamp<candidate.head.timestamp||head.timestamp>=deadline||identity.reviewedAt>head.timestamp||identity.expiresAt<=head.timestamp||deadline>consent.expiresAt||(await provider.getBlock(candidate.head.number))?.hash!==candidate.head.hash)throw deny();
 // Re-read reward budget on fresh canonical block after provider round trip.
 const fresh=await prepareRouterCandidate({pool:c,provider,routerAddress:d.router,routerCodeHash:d.routerCodeHash,vaultAddress:d.vault,jobId,sessionOwner,deadline});
 if(fresh.typed.digest!==candidate.typed.digest||fresh.head.timestamp< head.timestamp||fresh.head.timestamp>=deadline||identity.expiresAt<=fresh.head.timestamp||(await observeFeeRewardBudget({provider,candidate:fresh})).status!=="reward_budget_observed")throw deny();
 const now=fresh.head.timestamp;
 // An exact-job operator must not commit an immutable pair without runway.
 if(env.VERION_PROTOCOL_FEE_OPERATOR_ACTION==="reserve"&&deadline-now<120)throw deny();
 const proof=verifyProtocolFeeConsent({binding:identity.binding,consent,epoch,evidenceDigest,feeTerms,env,signature:ownerSignature,now});
 if(proof.feeWei!==identity.binding.feeWei)throw deny();
 let reviewValues;
 if(ownerReview!==undefined){
  const checked=prepareAtomicFeeIdentity({job:j,previous,sessionOwner,ownerReview,now});
  if(checked.reviewDigest!==identity.reviewDigest||!Number.isSafeInteger(snapshot.block)||snapshot.block<=0)throw deny();
  reviewValues=[jobId,j.payer_agent,checked.binding,checked.legacy,checked.reviewDigest,ownerReview.signature.toLowerCase(),now,checked.expiresAt,snapshot.block];
 }
 await writeFeeReservationRecords({client:c,reviewValues,reservationValues:[jobId,proof.proofDigest,fresh.typed.digest,evidenceDigest,consent,feeTerms,ownerSignature.toLowerCase(),epoch,addr(identity.binding.gasWallet),identity.binding.policyDigest,identity.binding.walletDigest,consent.rewardWei,proof.feeWei,consent.maxGasWei,proof.maxTotalWei,now,deadline]});
 await c.query("COMMIT");
 return {...closed,status:"fee_reservation_recorded",identityJournaledAtomically:ownerReview!==undefined,jobId,proofDigest:proof.proofDigest,voucherDigest:fresh.typed.digest};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
