import {versionedWorkerGate,assertVersionedNoAttempt} from "./protocol-fee-versioned-live-gate.mjs";
import {readLiveVersionedScope} from "./protocol-fee-versioned-scope.mjs";
import {generationWorkerGate,readLiveGenerationScope,assertGenerationNoExecution} from "./protocol-fee-generation-live-scope.mjs";
import {reviewProtocolFeeEnvelope} from "./protocol-fee-consent.mjs";
import {assertLegacyFeeGeneration} from "./protocol-fee-generation-fence.mjs";
import {getAddress,keccak256,Transaction,Interface} from "ethers";
import {readFileSync} from "node:fs";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {readSettlementIdentity} from "./standard-settlement-identity.mjs";
import {probeFeeWalletIdentity} from "./protocol-fee-wallet-binding.mjs";
import {prepareRouterCandidate,checkSignedRouterCandidate} from "./router-settlement.mjs";
import {observeFeeRewardBudget} from "./protocol-fee-reward-budget.mjs";
import {observeExactFeeQuote} from "./protocol-fee-exact-quote.mjs";
import {reviewQuotedFeeJournal} from "./protocol-fee-quote-review.mjs";
const route=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Live fee review blocked");
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,retryAllowed:false,mainnetFeeBoundVerified:false};
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED"];
// Production-shaped canonical read boundary; not a live worker or public API.
// Requires an existing separately authorized exact-job reservation and
// verifier signature. Cannot create either, sign, fund, broadcast or write.
export async function reviewLiveFeeCandidate(args={}){return reviewCandidate(args);}
// Internal worker-only variant. Caller owns the common DB lock and transaction;
// never expose its private envelope or verifier signature via an API or logs.
export async function reviewLockedFeeCandidate({client,...args}={}){
 if(!client)throw deny();
 return reviewCandidate(args,client);
}
async function reviewCandidate({pool,provider,verifierSignature,env={},fetchImpl=globalThis.fetch,generation=1}={},lockedClient){
 let c,stage="configuration";
 const versioned=Number.isSafeInteger(generation)&&generation>=3,successor=versioned||generation===2;
 if(!versioned&&generation!==1&&generation!==2)return {...closed,status:"disabled"};
 if(successor&&(!lockedClient||!(versioned?versionedWorkerGate({pool,env,role:"payment"}):generationWorkerGate({pool,env,role:"payment"}))))return {...closed,status:"disabled"};
 try{
 if(env.VERION_PROTOCOL_FEE_LIVE_REVIEW_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true")||env.VERION_PROTOCOL_FEE_TEST_JOB_ID!==target.jobId||!env.ROBINHOOD_DATABASE_URL||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal"||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||typeof verifierSignature!=="string"||!/^0x[0-9a-f]{130}$/i.test(verifierSignature))return {...closed,status:"disabled"};
 if(addr(env.VERION_PROTOCOL_FEE_WALLET_ADDRESS)!==addr(target.feeWalletAddress))throw deny();
 stage="contract";await verifyFeeRouteRelease(provider);
 stage="journal";c=lockedClient??await pool.connect();
 if(!lockedClient){await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");await c.query("SET LOCAL statement_timeout='10s'; SET LOCAL idle_in_transaction_session_timeout='45s'");}
 const jobId=target.jobId;
 if(!successor)await assertLegacyFeeGeneration({client:c,jobId});
 const generationScope=successor?await (versioned?readLiveVersionedScope:readLiveGenerationScope)({client:c,env,now:Math.floor(Date.now()/1000),expectedGeneration:generation}):null;
 if(successor&&!generationScope)throw deny();
 const {rows:[j]}=await c.query("SELECT id,payer_agent::text,worker_agent::text,reward_wei::text,status,approval_signature,result->>'digest' AS result_digest FROM nevo_robinhood.jobs WHERE id=$1",[jobId]);
 const r=successor?generationScope.reservation:(await c.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[jobId])).rows[0];
 const identity=successor?generationScope.identity:await readJournaledFeeIdentity({client:c,jobId});
 if(successor)await assertGenerationNoExecution(c);if(versioned)await assertVersionedNoAttempt(c);
 if(!j||j.status!=="pending"||j.approval_signature!==null||j.payer_agent!==target.payerAgent||j.worker_agent!==target.workerAgent||j.reward_wei!==target.rewardWei||"0x"+j.result_digest!==target.evidenceDigest||!r||!identity||String(r.reward_wei)!==target.rewardWei||String(r.fee_wei)!==target.feeWei||r.evidence_digest!==target.evidenceDigest||addr(identity.binding.gasWallet)!==addr(target.feeWalletAddress)||addr(identity.binding.owner)!==addr(env.ROUTER_TEST_OWNER))throw deny();
 for(const table of ["protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes","protocol_fee_receipt_links","router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","privy_production_consents","privy_voucher_reservations","privy_execution_attempts","standard_job_consents","agent_aa_attempts","privy_voucher_handoffs","privy_execution_hashes","privy_execution_receipts","router_relay_attempts","confirmed_job_payments"]){
  const {rows:[p]}=await c.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+table]);
  if(table.startsWith("protocol_fee_")&&!p?.present)throw deny();
  if(p?.present){const {rows:[x]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+" WHERE job_id=$1) AS conflict",[jobId]);if(x?.conflict!==false)throw deny();}
 }
 const previous=await readSettlementIdentity({client:c,agentId:j.payer_agent}),b=identity.binding,l=identity.legacy;
 if(previous?.provider!=="privy"||addr(previous.owner)!==b.owner||previous.appId!==b.appId||previous.policyOwnerId!==b.policyOwnerId||previous.walletId!==l.walletId||previous.policyId!==l.policyId||previous.signerId!==l.signerId||addr(previous.gasWallet)!==addr(l.gasWallet))throw deny();
 stage="provider";const snapshots=await probeFeeWalletIdentity({binding:b,legacy:l,provider,env:{...env,VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true"},fetchImpl});
 if(snapshots.status!=="fee_wallet_identity_observed"||snapshots.snapshotsMatch!==true)throw deny();
 stage="evidence_and_budget";const deadline=Number(r.deadline);
 const candidate=await prepareRouterCandidate({pool:c,provider,routerAddress:d.router,routerCodeHash:d.routerCodeHash,vaultAddress:d.vault,jobId,sessionOwner:b.owner,deadline});
 if(candidate.typed.digest!==r.voucher_digest||String(candidate.typed.message.epoch)!==String(r.epoch)||addr(candidate.verifier)!==addr(r.consent.verifier))throw deny();
 const budget=await observeFeeRewardBudget({provider,candidate});
 if(budget.status!=="reward_budget_observed")return {...closed,status:"live_review_budget_blocked",blockers:budget.blockers};
 const simulation=await checkSignedRouterCandidate({provider,candidate,signature:verifierSignature});
 if(simulation.status!=="router_simulation_passed")throw deny();
 const head=candidate.head,now=head.timestamp;
 const p=await candidate.contract.policy(j.payer_agent,{blockTag:head.number});
 stage="quote";
 const quote=await observeExactFeeQuote({provider,candidate,authorization:{binding:b,consent:r.consent,epoch:String(r.epoch),evidenceDigest:r.evidence_digest,feeTerms:r.fee_terms,signature:r.owner_signature,now},verifierSignature,env:{...env,VERION_PROTOCOL_FEE_EXACT_QUOTE_ENABLED:"true"}});
 if(quote.status!=="exact_fee_quote_observed")return {...closed,status:"live_review_quote_blocked",quoteStatus:quote.status,quoteStage:quote.detailStage??quote.stage??null};
 const balance=await provider.getBalance(b.gasWallet,head.number);
 const observation={canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,legacyGasDisabled:budget.checks.legacyGasDisabled,recipientAllowed:budget.checks.recipientAllowed,now,block:head.number,blockHash:head.hash,chainId:4663,routeCodeHash:d.routeCodeHash,routerCodeHash:d.routerCodeHash,epoch:String(r.epoch),gasWalletBalanceWei:String(balance),remainingRewardWei:target.rewardWei,nonce:quote.nonce,pendingNonce:quote.nonce,policyExpiresAt:Number(p.terms.expiresAt),owner:b.owner,gasWallet:b.gasWallet,vaultOperator:d.router,verifier:candidate.verifier,routeRouter:d.router,routeTreasury:d.treasury,routeFeeBps:20,policyDigest:b.policyDigest,walletDigest:b.walletDigest,feeWalletReviewDigest:identity.reviewDigest};
 stage="journal_binding";
 const unsigned=Transaction.from({type:2,chainId:4663,to:d.routeAddress,data:route.encodeFunctionData("settleWithFee",[candidate.typed.message,verifierSignature]),value:BigInt(quote.feeWei),nonce:quote.nonce,gasLimit:BigInt(quote.gasLimit),maxFeePerGas:BigInt(quote.maxFeePerGas),maxPriorityFeePerGas:BigInt(quote.maxPriorityFeePerGas),accessList:[]}).unsignedSerialized;
 if(keccak256(unsigned)!==quote.envelopeDigest)throw deny();
 const reviewed=successor?{...reviewProtocolFeeEnvelope({authorization:{binding:b,consent:r.consent,epoch:String(r.epoch),evidenceDigest:r.evidence_digest,feeTerms:r.fee_terms,signature:r.owner_signature,now,env:{VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash}},verifierSignature,deadline,unsigned,observation}),envelopeDigest:keccak256(unsigned),attemptAlreadyJournaled:false}:await reviewQuotedFeeJournal({client:c,jobId,quote,observation,verifierSignature});
 if(successor&&(reviewed.proofDigest!==r.proof_digest||quote.voucherDigest!==r.voucher_digest||quote.nonce!==generationScope.pkg.approval.terms.nonce||reviewed.maximumNetworkFeeWei!==quote.maximumNetworkFeeWei||deadline-now<=35))throw deny();
 const tip=await provider.getBlock("latest");
 if(reviewed.attemptAlreadyJournaled||!tip?.hash||tip.timestamp<head.timestamp||tip.timestamp-head.timestamp>15||tip.timestamp>=deadline||(await provider.getBlock(head.number))?.hash!==head.hash||await provider.getBalance(b.gasWallet,"pending")!==balance||await provider.getTransactionCount(b.gasWallet,"pending")!==quote.nonce||keccak256(await provider.getCode(d.routeAddress,tip.number))!==d.routeCodeHash||(await provider.getNetwork()).chainId!==4663n)throw deny();
 const summary={...closed,status:"live_candidate_readonly_reviewed",jobId,block:head.number,proofDigest:r.proof_digest,voucherDigest:r.voucher_digest,envelopeDigest:reviewed.envelopeDigest,maximumNetworkFeeWei:reviewed.maximumNetworkFeeWei,maximumWalletDebitWei:reviewed.maximumWalletDebitWei,feeWei:reviewed.feeWei,requiresFreshLockedExecutionReview:true};
 if(!lockedClient)return summary;
 if(keccak256(unsigned)!==reviewed.envelopeDigest)throw deny();
 return {...summary,privateEnvelope:{unsigned,binding:b,observation,deadline,ownerTotalCapWei:String(r.max_total_wei),ownerGasCapWei:String(r.max_gas_wei)}};
 }catch{return {...closed,status:"live_candidate_review_blocked",stage};}finally{if(c&&!lockedClient){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
