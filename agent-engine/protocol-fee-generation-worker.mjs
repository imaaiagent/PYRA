import {versionedWorkerGate,assertVersionedSchemaActive,assertVersionedNoAttempt} from "./protocol-fee-versioned-live-gate.mjs";
import {readLiveVersionedScope} from "./protocol-fee-versioned-scope.mjs";
import {reconcileLiveVersionedAccounting} from "./protocol-fee-versioned-receipt.mjs";
import {reconcileLiveGenerationAccounting} from "./protocol-fee-generation-receipt.mjs";
// Exact-job successor worker. No automatic activation or retry of attempts.
import {readFileSync} from "node:fs";
import {Wallet,getAddress} from "ethers";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {prepareRouterCandidate,routerTypedData} from "./router-settlement.mjs";
import {observeFeeRewardBudget} from "./protocol-fee-reward-budget.mjs";
import {probeFeeWalletIdentity} from "./protocol-fee-wallet-binding.mjs";
import {encryptFeeVoucher,decryptFeeVoucher} from "./protocol-fee-verifier-handoff.mjs";
import {generationWorkerGate,readLiveGenerationScope,assertGenerationNoExecution,assertGenerationSchemaReady} from "./protocol-fee-generation-live-scope.mjs";
import {executeOneShotFeePilot} from "./protocol-fee-one-shot-pilot.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Generation worker blocked");
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false};
// A busy journal is not an attempted voucher or payment. Never wait for a
// writer while holding this transaction; roll back and report a pre-dispatch
// observation only. Unexpected lock results and all other failures stay closed.
export async function tryVerifierJournalLock(client){
 const {rows}=await client.query("SELECT pg_try_advisory_xact_lock(4663,8135) AS acquired");
 if(rows?.length!==1||typeof rows[0]?.acquired!=="boolean")throw deny();
 return rows[0].acquired;
}
export async function runGenerationWorkerTick({pool,provider,role,env={},clock=Date.now,fetchImpl=globalThis.fetch,versioned=false}={}){
 if(!(versioned?versionedWorkerGate({pool,env,role}):generationWorkerGate({pool,env,role})))return {...closed,status:"generation_worker_disabled"};
 let c,stage="connection";
 try{
  c=await pool.connect();await c.query(role==="verifier"?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
  stage="journal_lock";
  if(role==="verifier"&&!await tryVerifierJournalLock(c))return {...closed,status:"generation_worker_waiting_journal_lock",stage};
  stage="schema";
  if(versioned)await assertVersionedSchemaActive(c,env);else await assertGenerationSchemaReady(c,env);
  const attemptTable=versioned?"protocol_fee_versioned_attempts":"protocol_fee_generation_attempts";
  const {rows:[attempt]}=await c.query("SELECT job_id FROM nevo_robinhood."+attemptTable+" WHERE job_id=$1",[t.jobId]);
  if(attempt){
   if(role!=="payment")return {...closed,status:"generation_attempt_requires_reconciliation"};
   await c.query("ROLLBACK");c.release();c=null;
   return await (versioned?reconcileLiveVersionedAccounting:reconcileLiveGenerationAccounting)({pool,provider,env});
  }
  stage="authorization";
  const now=Math.floor(clock()/1000),s=await (versioned?readLiveVersionedScope:readLiveGenerationScope)({client:c,env,now});
  if(!s)return {...closed,status:"generation_worker_waiting_authorization"};
  stage="journal_conflicts";
  await assertGenerationNoExecution(c);if(versioned)await assertVersionedNoAttempt(c);
  const {pkg,identity}=s,b=identity.binding,generation=versioned?s.generation:2;
  if(versioned&&env.VERION_EXPECTED_GENERATION!==undefined&&String(generation)!==env.VERION_EXPECTED_GENERATION)return {...closed,status:"generation_worker_unexpected_generation"};
  stage="voucher_lookup";
  const {rows:[v]}=versioned?await c.query("SELECT * FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=$1 AND generation=$2",[t.jobId,generation]):await c.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_vouchers WHERE job_id=$1",[t.jobId]);
  const typed=routerTypedData({routerAddress:d.router,job:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch:pkg.epoch,deadline:pkg.deadline});
  const terms={jobId:t.jobId,proofDigest:s.reservation.proof_digest,voucherDigest:s.reservation.voucher_digest,keyDigest:env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST};
  if(typed.digest!==terms.voucherDigest)throw deny();
  if(role==="payment"){
   if(!v)return {...closed,status:"generation_worker_waiting_voucher"};
   if(v.proof_digest!==terms.proofDigest||v.voucher_digest!==terms.voucherDigest||v.key_digest!==terms.keyDigest||Number(v.issued_at)>now)throw deny();
   const verifierSignature=decryptFeeVoucher({typed,verifier:pkg.consent.verifier,privateKey:env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY,terms,packet:v.packet});
   await c.query("ROLLBACK");c.release();c=null;
   // The one-shot routine reacquires the shared lock, checks exact
   // canonical evidence, provider policy, owner cap and nonce, then journals
   // an attempt and signed hash before any single broadcast.
   return await executeOneShotFeePilot({pool,provider,verifierSignature,approval:pkg.approval,env,clock,fetchImpl,generation});
  }
  if(v)return {...closed,status:"generation_worker_voucher_already_recorded"};
  stage="deadline";
  if(pkg.deadline-now<=60)throw deny();
  stage="route";
  await verifyFeeRouteRelease(provider);
  const {rows:[job]}=await c.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[t.jobId]);
  if(job?.status!=="pending"||job.approval_signature!==null)throw deny();
  stage="candidate";
  const candidate=await prepareRouterCandidate({pool:c,provider,routerAddress:d.router,routerCodeHash:d.routerCodeHash,vaultAddress:d.vault,jobId:t.jobId,sessionOwner:b.owner,deadline:pkg.deadline});
  const verifier=new Wallet(env.ROUTER_VERIFIER_PRIVATE_KEY);
  if(candidate.typed.digest!==typed.digest||addr(candidate.verifier)!==addr(verifier.address)||addr(pkg.consent.verifier)!==addr(verifier.address)||addr(env.ROUTER_VERIFIER_ADDRESS)!==addr(verifier.address)||(await observeFeeRewardBudget({provider,candidate})).status!=="reward_budget_observed")throw deny();
  stage="wallet_identity";
  const snapshot=await probeFeeWalletIdentity({binding:b,legacy:identity.legacy,provider,env:{...env,VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true"},fetchImpl});
  stage="freshness";
  const tip=await provider.getBlock("latest"),issuedAt=Math.floor(clock()/1000);
  if(snapshot.status!=="fee_wallet_identity_observed"||snapshot.snapshotsMatch!==true||!tip?.hash||tip.timestamp<candidate.head.timestamp||tip.timestamp-candidate.head.timestamp>15||pkg.deadline-issuedAt<=60||pkg.deadline-tip.timestamp<=60||(await provider.getBlock(candidate.head.number))?.hash!==candidate.head.hash||await provider.getTransactionCount(b.gasWallet,"latest")!==pkg.approval.terms.nonce||await provider.getTransactionCount(b.gasWallet,"pending")!==pkg.approval.terms.nonce)throw deny();
  stage="voucher_signing";
  const signature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
  const packet=encryptFeeVoucher({typed,verifier:verifier.address,signature,publicKey:env.STANDARD_PRIVY_HANDOFF_PUBLIC_KEY,terms});
  stage="voucher_journal";
  if(versioned)await c.query("INSERT INTO nevo_robinhood.protocol_fee_versioned_vouchers(job_id,generation,proof_digest,voucher_digest,key_digest,packet,issued_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[t.jobId,generation,terms.proofDigest,terms.voucherDigest,terms.keyDigest,packet,issuedAt]);
  else await c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_vouchers(job_id,proof_digest,voucher_digest,key_digest,packet,issued_at) VALUES($1,$2,$3,$4,$5,$6)",[t.jobId,terms.proofDigest,terms.voucherDigest,terms.keyDigest,packet,issuedAt]);
  stage="voucher_commit";
  await c.query("COMMIT");
  return {...closed,status:"generation_worker_voucher_recorded"};
 }catch{return {...closed,status:"generation_worker_blocked",stage};}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
