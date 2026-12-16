import {getAddress,verifyMessage,id,TypedDataEncoder,Contract,keccak256,ZeroAddress} from "ethers";
import {routerTypedData,prepareRouterCandidate,ROUTER_ABI} from "./router-settlement.mjs";
import {probePrivyPolicy} from "./standard-privy-policy-probe.mjs";
import {probePrivyWallet} from "./standard-privy-wallet-probe.mjs";
import {remainingPolicyCaps} from "./standard-privy-settlement-audit.mjs";
import {standardAgentConsentMessage} from "./standard-agent-signing.mjs";
import {manualPrivyReviewMessage} from "./standard-privy-manual-review.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
const addr=x=>getAddress(x).toLowerCase(),hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x),num=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const ident=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
// The caller must hold the common settlement lock when consuming a binding.
// A provider-neutral identity is not an execution capability.
export async function readSettlementIdentity({client,agentId}){
 if(!num(agentId))throw Error("Invalid agent");
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=$1",[agentId]);
 const {rows:[k]}=await client.query("SELECT * FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1",[agentId]);
 const {rows:[legacy]}=await client.query("SELECT agent_id FROM nevo_robinhood.signer_provision_requests WHERE agent_id=$1",[agentId]);
 if([r,k,legacy].filter(Boolean).length>1)throw Error("Conflicting settlement identity");
 if(!r)return k?{provider:"kms",state:k.state==="provisioned"?"identity_recorded":"requested",agentId,paymentAuthorized:false}:null;
 const b={agentId,owner:addr(r.owner),vault:addr(r.vault),router:addr(r.router),routerCodeHash:r.router_code_hash,gasWallet:addr(r.gas_wallet),appId:r.app_id,walletId:r.wallet_id,policyId:r.policy_id,policyDigest:r.policy_digest,walletDigest:r.wallet_digest,signerId:r.runtime_signer_id,policyOwnerId:r.policy_owner_id};
 b.internalReference=standardPrivyExternalId(b);
 if(r.review_mode!=="manual_pilot"||r.external_id!==b.internalReference||![b.appId,b.walletId,b.policyId,b.signerId,b.policyOwnerId].every(ident)||b.signerId===b.policyOwnerId||![b.routerCodeHash,b.policyDigest,b.walletDigest].every(hash)||!Number.isSafeInteger(Number(r.expires_at))||addr(verifyMessage(manualPrivyReviewMessage(b,Number(r.expires_at)),r.signature))!==b.owner)throw Error("Unverified Privy identity");
 const {rows:[conflict]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.standard_gas_wallets WHERE gas_wallet=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests WHERE operator_address=$1) AS blocked",[b.gasWallet]);
 if(conflict?.blocked!==false)throw Error("Conflicting wallet address");
 return {...b,provider:"privy",state:"identity_reviewed",paymentAuthorized:false};
}
// Distinct domain; existing owner review signatures and old KMS consents cannot
// authorize this envelope. The proof pins the result and new router epoch.
export function privyJobConsentMessage({binding:b,consent:c,epoch,evidenceDigest}){
 if(b?.provider!=="privy"||b.state!=="identity_reviewed"||!num(epoch)||!hash(evidenceDigest)||!hash(b.policyDigest)||!hash(b.walletDigest)||!ident(b.appId)||!ident(b.walletId)||!ident(b.policyId)||!ident(b.signerId)||!ident(b.policyOwnerId)||b.signerId===b.policyOwnerId||b.internalReference!==standardPrivyExternalId(b)||b.agentId!==c.payer||b.routerCodeHash!==c.routerCodeHash)throw Error("Invalid Privy consent binding");
 for(const k of ["owner","vault","router","gasWallet"])if(addr(b[k])!==addr(c[k]))throw Error("Identity mismatch");
 return ["VERION Privy exact-job consent rehearsal v1",standardAgentConsentMessage(c),"Router epoch: "+epoch,"Evidence digest: "+evidenceDigest,"App: "+b.appId,"Wallet: "+b.walletId,"Policy: "+b.policyId,"Policy digest: "+b.policyDigest,"Wallet digest: "+b.walletDigest,"Runtime signer: "+b.signerId,"Policy admin: "+b.policyOwnerId,"Internal reference: "+b.internalReference,"Staged proof only; no voucher issuance, wallet signing or broadcast until separately authorized."].join("\n");
}
export function verifyPrivyJobConsent({binding,consent,epoch,evidenceDigest,signature,now}){
 const message=privyJobConsentMessage({binding,consent,epoch,evidenceDigest});
 if(!Number.isSafeInteger(now)||now<1||consent.expiresAt<=now||consent.expiresAt-now>604800||typeof signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(signature)||addr(verifyMessage(message,signature))!==addr(binding.owner))throw Error("Invalid exact-job proof");
 return {digest:id(message),paymentAuthorized:false,broadcast:false};
}
// Test-only store. Not exposed via any production API, worker or voucher issuer.
export async function stagePrivyJobConsentLocal({pool,provider,env={},consent,epoch,evidenceDigest,signature}){
 if(env.STANDARD_AGENT_LOCAL_TEST!=="true"||env.STANDARD_PRIVY_CONSENT_REHEARSAL_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||["STANDARD_AGENT_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED"].some(k=>env[k]==="true")||provider._getConnection().url!=="http://127.0.0.1:18545"||(await provider.getNetwork()).chainId!==4663n)throw Error("Privy consent rehearsal disabled");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const b=await readSettlementIdentity({client:c,agentId:consent.payer});
 const head=await provider.getBlock("latest");if(!head?.hash)throw Error("Missing canonical head");
 const proof=verifyPrivyJobConsent({binding:b,consent,epoch,evidenceDigest,signature,now:head.timestamp});
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Chain changed");
 await c.query("INSERT INTO nevo_robinhood.privy_job_consent_rehearsals(job_id,payer_agent,epoch,evidence_digest,consent,signature,proof_digest,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[consent.jobId,consent.payer,epoch,evidenceDigest,JSON.stringify(consent),signature.toLowerCase(),proof.digest,consent.expiresAt]);
 await c.query("COMMIT");return {status:"consent_rehearsed",...proof};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}

 // Review a fresh router candidate against a rehearsal proof. This is NOT
 // production consent and must never be used to issue a voucher or sign.
 // All observations must originate from trusted canonical reads under the
 // settlement lock. Missing/unknown fee bounds remain explicit blockers.
 export function reviewPrivyJobCandidate({binding,consent,epoch,evidenceDigest,signature,candidate,observation}){
  const proof=verifyPrivyJobConsent({binding,consent,epoch,evidenceDigest,signature,now:observation?.now});
  return reviewCandidateFacts({binding,consent,epoch,evidenceDigest,candidate,observation,proof});
 }
 function reviewCandidateFacts({binding,consent,epoch,evidenceDigest,candidate,observation,proof}){
  const c=consent,o=observation,m=candidate?.typed?.message;
  if(!m||candidate.jobId!==c.jobId||candidate.typed.domain.chainId!==4663||
    addr(candidate.typed.domain.verifyingContract)!==addr(c.router)||
    addr(candidate.owner)!==addr(c.owner)||addr(candidate.verifier)!==addr(c.verifier)||
    m.jobId!==id("VERION_JOB_V1:"+c.jobId)||m.payer!==c.payer||m.worker!==c.worker||
    m.reward!==c.rewardWei||m.evidenceDigest!==evidenceDigest||m.epoch!==epoch||
    !num(m.deadline)||BigInt(m.deadline)<=BigInt(o.now)||BigInt(m.deadline)>BigInt(c.expiresAt))
    throw Error("Exact job candidate mismatch");
  if(o.chainId!==4663||!Number.isSafeInteger(o.block)||o.block<1||!hash(o.blockHash)||
    candidate.head?.number!==o.block||candidate.head?.hash!==o.blockHash||
    candidate.head?.timestamp!==o.now||o.canonical!==true||o.evidenceRechecked!==true||
    o.noConflictingPayments!==true||o.providerSnapshotsMatch!==true||
    o.policyDigest!==binding.policyDigest||o.walletDigest!==binding.walletDigest||
    o.routerCodeHash!==c.routerCodeHash||o.epoch!==epoch||
    !Number.isSafeInteger(o.policyExpiresAt)||o.policyExpiresAt<Number(m.deadline)||
    o.recipientAllowed!==true||o.legacyGasDisabled!==true||
    addr(o.owner)!==addr(c.owner)||addr(o.vaultOperator)!==addr(c.router)||
    addr(o.gasWallet)!==addr(c.gasWallet)||addr(o.verifier)!==addr(c.verifier))
    throw Error("Current settlement observations mismatch");
  const uint=x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(x)&&BigInt(x)<2n**256n;
  if(![o.remainingRewardWei,o.gasWalletBalanceWei].every(uint)||BigInt(o.remainingRewardWei)<BigInt(c.rewardWei))
    throw Error("Insufficient reward capacity");
  const blockers=["production_owner_consent_required","privy_execution_not_integrated","mainnet_full_fee_bound_not_verified"];
  if(o.legacyEscrowRetainedWei!==undefined){
    if(!uint(o.legacyEscrowRetainedWei))throw Error("Invalid retained escrow");
    if(BigInt(o.legacyEscrowRetainedWei)>0n)blockers.push("retained_escrow_execution_review_required");
  }
  if(o.estimatedGasWei!=null){
    if(!uint(o.estimatedGasWei))throw Error("Invalid gas estimate");
    if(BigInt(o.estimatedGasWei)>BigInt(c.maxGasWei))throw Error("Gas estimate exceeds owner cap");
    if(BigInt(o.estimatedGasWei)>BigInt(o.gasWalletBalanceWei))blockers.push("gas_wallet_insufficient");
  }else blockers.push("gas_estimate_unavailable");
  return {status:"rehearsal_candidate_reviewed",jobId:c.jobId,proofDigest:proof.digest,block:o.block,blockers,
    paymentAuthorized:false,broadcast:false,executionReady:false,mainnetFeeBoundVerified:false};
 }

// A separate owner message for one production job. Not a release flag,
// budget approval, signed transaction, or permission to spend other jobs.
export function privyProductionConsentMessage(args){
 const lines=privyJobConsentMessage(args).split("\n");
 lines[0]="VERION Privy production exact-job authorization v1";
 lines[lines.length-1]="Authorize only this verified job reward and maximum total network fee, subject to current policy and separate execution safeguards. No other jobs, direct transfers, protocol fees or unlimited spending.";
 return lines.join("\n");
}
export function verifyPrivyProductionConsent({binding,consent,epoch,evidenceDigest,signature,now}){
 const message=privyProductionConsentMessage({binding,consent,epoch,evidenceDigest});
 if(!Number.isSafeInteger(now)||now<1||consent.expiresAt<=now||consent.expiresAt-now>604800||
 !/^0x[0-9a-f]{130}$/i.test(signature||"")||addr(verifyMessage(message,signature))!==addr(binding.owner))
 throw Error("Invalid production exact-job consent");
 return {digest:id(message),paymentAuthorized:false,broadcast:false};
}
// Offline verification only. Independently reconstruct EIP-712 data;
// rehearsal signatures cannot satisfy this distinct production domain.
// No database write, voucher, provider signing or broadcast.
export function reviewPrivyProductionCandidate({binding,consent,epoch,evidenceDigest,signature,candidate,observation}){
 const proof=verifyPrivyProductionConsent({binding,consent,epoch,evidenceDigest,signature,now:observation?.now});
 const reviewed=reviewCandidateFacts({binding,consent,epoch,evidenceDigest,candidate,observation,proof});
 const t=candidate.typed,expected=routerTypedData({routerAddress:consent.router,job:{
 id:consent.jobId,payer_agent:consent.payer,worker_agent:consent.worker,reward_wei:consent.rewardWei,
 result_digest:evidenceDigest.slice(2)},epoch,deadline:Number(t.message.deadline)});
 if(t.digest!==expected.digest||TypedDataEncoder.hash(t.domain,t.types,t.message)!==expected.digest)
 throw Error("Production voucher domain mismatch");
 return {...reviewed,status:"production_consent_reviewed",voucherDigest:expected.digest,
 blockers:[...reviewed.blockers.filter(x=>x!=="production_owner_consent_required"),"locked_production_consent_journal_required","provider_enforcement_required"],
 paymentAuthorized:false,broadcast:false,executionReady:false};
}

// Paused production preview: trusted reads under the common settlement lock.
// No persistence, reservation, voucher signing, wallet signing or broadcast.
// In particular, no estimated fee is promoted into a guaranteed mainnet bound.
const previewExecutionFlags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
export async function reviewLockedPrivyProductionJob(args){return lockedPrivyProductionJob(args,false);}
// Private startup diagnostic, not a public endpoint or consent challenge.
// The proposed gas cap is a review input only, never owner authorization.
export async function preflightPrivyProductionConsent({pool,provider,env=process.env}){
 const base={paymentAuthorized:false,broadcast:false,executionReady:false,mainnetFeeBoundVerified:false};
 if(env.STANDARD_PRIVY_CONSENT_PREFLIGHT_ENABLED!=="true"||env.STANDARD_PRIVY_CONSENT_UI_ENABLED==="true"||
 env.STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED==="true"||env.STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED==="true")return {...base,status:"disabled"};
 try{
 const result=await lockedPrivyProductionJob({pool,provider,env:{...env,STANDARD_PRIVY_CONSENT_MAX_GAS_WEI:env.STANDARD_PRIVY_PREFLIGHT_GAS_CAP_WEI},sessionOwner:env.ROUTER_TEST_OWNER,consent:{owner:env.ROUTER_TEST_OWNER,payer:env.STANDARD_PRIVY_TEST_AGENT_ID,jobId:env.STANDARD_PRIVY_TEST_JOB_ID}},false,true,true);
 return {...base,status:"consent_preflight_passed",jobId:result.consent.jobId,payer:result.consent.payer,worker:result.consent.worker,rewardWei:result.consent.rewardWei,proposedGasCapWei:result.consent.maxGasWei,epoch:result.epoch,legacyEscrowRetainedWei:result.legacyEscrowRetainedWei,blockers:result.blockers};
 }catch{return {...base,status:"consent_preflight_unavailable"};}
}
export async function prepareLockedPrivyProductionConsent({pool,provider,env=process.env,sessionOwner,agentId}){
 return lockedPrivyProductionJob({pool,provider,env,sessionOwner,consent:{owner:sessionOwner,payer:agentId,jobId:env.STANDARD_PRIVY_TEST_JOB_ID}},false,true);
}
 // The journal records evidence, not permission to issue or sign a voucher.
 // Explicit opt-in and a separately installed schema are required.
 export async function saveLockedPrivyProductionConsent(args){return lockedPrivyProductionJob(args,true);}
 // Private, opt-in reservation boundary. No signer, executable voucher or
 // broadcast. The exact recorded proof must be explicitly selected.
 export async function reserveLockedPrivyProductionVoucher({pool,provider,env=process.env,sessionOwner,agentId}){
 return lockedPrivyProductionJob({pool,provider,env,sessionOwner,consent:{owner:sessionOwner,payer:agentId,jobId:env.STANDARD_PRIVY_TEST_JOB_ID}},false,false,false,true);
 }
 // Internal quote boundary: reload the proof and reservation from locked
 // storage, recheck live facts and accept only an independently signed voucher.
 // No signer callback, execution attempt, raw transaction or broadcast.
 export async function reviewLockedPrivyMainnetEnvelope({pool,provider,env=process.env,sessionOwner,agentId,verifierSignature}){
 return lockedPrivyProductionJob({pool,provider,env,sessionOwner,consent:{owner:sessionOwner,payer:agentId,jobId:env.STANDARD_PRIVY_TEST_JOB_ID},verifierSignature},false,false,false,false,true);
 }
 // Explicit attempt staging is an internal journal operation only.
 // It never asks Privy to sign and cannot release a transaction.
 export async function stageLockedPrivyMainnetAttempt({pool,provider,env=process.env,sessionOwner,agentId,verifierSignature}){
 if(env.STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED!=="true"||env.STANDARD_PRIVY_ATTEMPT_STAGE_ACK!=="journal-only-v1")throw Error("Attempt staging disabled");
 return lockedPrivyProductionJob({pool,provider,env,sessionOwner,consent:{owner:sessionOwner,payer:agentId,jobId:env.STANDARD_PRIVY_TEST_JOB_ID},verifierSignature},false,false,false,false,true,true);
 }
 async function lockedPrivyProductionJob({pool,provider,env=process.env,sessionOwner,consent:c,epoch,evidenceDigest,signature,deadline,verifierSignature},persist,prepare=false,preflight=false,reserve=false,quote=false,stage=false){
 if(quote&&(persist||prepare||preflight||reserve||env.STANDARD_PRIVY_MAINNET_ENVELOPE_REVIEW_ENABLED!=="true"||env.STANDARD_PRIVY_EXACT_FEE_QUOTE_ENABLED!=="true"||!hash(env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST)||env.STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED==="true"||env.STANDARD_PRIVY_CONSENT_UI_ENABLED==="true"||env.STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED==="true"||!/^0x[0-9a-f]{130}$/i.test(verifierSignature||"")))throw Error("Locked envelope review disabled");
 if(reserve&&(persist||prepare||preflight||env.STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED!=="true"||env.STANDARD_PRIVY_VOUCHER_RESERVATION_ACK!=="reserve-only-v1"||!hash(env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST)||env.STANDARD_PRIVY_CONSENT_UI_ENABLED==="true"||env.STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED==="true"))throw Error("Voucher reservation disabled");
 if(preflight&&(persist||!prepare||env.STANDARD_PRIVY_CONSENT_PREFLIGHT_ENABLED!=="true"))throw Error("Invalid preflight");
 if(!preflight&&(persist||prepare)&&(env.STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED!=="true"||env.STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ACK!=="consent-evidence-only-v1"))throw Error("Production consent journal disabled");
 if((!preflight&&env.STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED!=="true")||env.SETTLEMENT_PAUSED!=="true"||
 env.STANDARD_AGENT_LOCAL_TEST==="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||
 env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||previewExecutionFlags.some(k=>env[k]==="true")||
 c?.payer!==env.STANDARD_PRIVY_TEST_AGENT_ID||c?.payer!==env.ROUTER_TEST_PAYER_AGENT_ID||
 c?.jobId!==env.STANDARD_PRIVY_TEST_JOB_ID||addr(sessionOwner)!==addr(c.owner)||
 addr(sessionOwner)!==addr(env.ROUTER_TEST_OWNER)||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").some(x=>x.trim().toLowerCase()===addr(sessionOwner)))
 throw Error("Production consent preview disabled");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong production chain");
 const client=await pool.connect();
 try{
 await client.query("BEGIN");
 await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='30s'");
 await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const binding=await readSettlementIdentity({client,agentId:c.payer});
 if(binding?.provider!=="privy"||binding.appId!==env.STANDARD_PRIVY_APP_ID||binding.walletId!==env.STANDARD_PRIVY_TEST_WALLET_ID||binding.policyId!==env.STANDARD_PRIVY_TEST_POLICY_ID||binding.policyDigest!==env.STANDARD_PRIVY_REVIEWED_POLICY_DIGEST||binding.walletDigest!==env.STANDARD_PRIVY_REVIEWED_WALLET_DIGEST||binding.signerId!==env.STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID||binding.policyOwnerId!==env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID||binding.routerCodeHash!==env.ROUTER_CODE_HASH||addr(binding.router)!==addr(env.ROUTER_ADDRESS)||addr(binding.vault)!==addr(env.ROBINHOOD_VAULT_ADDRESS)||addr(binding.gasWallet)!==addr(env.STANDARD_PRIVY_TEST_WALLET_ADDRESS))throw Error("Reviewed provider configuration mismatch");
 let priorConsent=null;
 let reservedProof=null,reservation=null;
 if(reserve||quote){
 const {rows:[stored]}=await client.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 ORDER BY reviewed_at DESC LIMIT 1",[c.jobId]);
 if(!stored||stored.proof_digest!==env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST||String(stored.payer_agent)!==c.payer||stored.policy_digest!==binding.policyDigest||stored.wallet_digest!==binding.walletDigest)throw Error("Reservation proof unavailable");
 const {rows:[busy]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1) AS blocked",[c.jobId]);
 if(reserve&&busy?.blocked!==false)throw Error("Voucher reservation unresolved; do not retry");
 if(quote){
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[c.jobId]);
 const {rows:[attempt]}=await client.query("SELECT job_id FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1",[c.jobId]);
 if(!r||r.proof_digest!==stored.proof_digest||attempt)throw Error("Unreserved or already attempted voucher");
 reservation=r;
 }
 const recorded=await provider.getBlock(Number(stored.reviewed_block));
 if(recorded?.hash!==stored.reviewed_block_hash||recorded.timestamp!==Number(stored.reviewed_at))throw Error("Recorded consent block changed");
 c=stored.consent;epoch=String(stored.epoch);evidenceDigest=stored.evidence_digest;signature=stored.signature;deadline=Number(stored.expires_at);
 const proof=verifyPrivyProductionConsent({binding,consent:c,epoch,evidenceDigest,signature,now:Number(stored.reviewed_at)});
 if(proof.digest!==stored.proof_digest||String(c.expiresAt)!==String(stored.expires_at)||!num(env.STANDARD_PRIVY_CONSENT_MAX_GAS_WEI)||BigInt(c.maxGasWei)>BigInt(env.STANDARD_PRIVY_CONSENT_MAX_GAS_WEI))throw Error("Stored consent proof mismatch");
 reservedProof=stored;
 if(quote)deadline=Number(reservation.deadline);
 }
 if(prepare||persist){
 const cap=env.STANDARD_PRIVY_CONSENT_MAX_GAS_WEI;
 if(!num(cap)||!prepare&&BigInt(c.maxGasWei)>BigInt(cap))throw Error("Consent gas cap unavailable");
 const {rows:[prior]}=await client.query("SELECT proof_digest,reviewed_at,reviewed_block,reviewed_block_hash,expires_at FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 ORDER BY reviewed_at DESC LIMIT 1",[c.jobId]);
 if(prior){
 if(env.STANDARD_PRIVY_CONSENT_RENEWAL_ENABLED!=="true")throw Error("Consent already recorded or unavailable");
 const {rows:[schema]}=await client.query("SELECT to_regclass('nevo_robinhood.privy_consent_generation_time_unique') IS NOT NULL AS present");
 if(schema?.present!==true)throw Error("Consent generation schema unavailable");
 const {rows:[reserved]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1) AS blocked",[c.jobId]);
 if(reserved?.blocked!==false)throw Error("Consent renewal blocked by reservation");
 const latest=await provider.getBlock("latest"),previous=await provider.getBlock(Number(prior.reviewed_block));
 if(!latest?.hash||!Number.isSafeInteger(latest.timestamp)||latest.timestamp<Number(prior.expires_at)||latest.number<=Number(prior.reviewed_block)||previous?.hash!==prior.reviewed_block_hash)throw Error("Consent already recorded or not safely expired");
 priorConsent=prior;
 }
 }
 const {rows:[activity]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.jobs WHERE status='approved') OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE status='reserved' OR job_id=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE status IN ('prepared','signed','submitted','uncertain')) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')) AS blocked",[c.jobId]);
 const {rows:[aa]}=await client.query("SELECT to_regclass('nevo_robinhood.agent_aa_attempts') IS NOT NULL AS present");
 if(activity?.blocked!==false||typeof aa?.present!=="boolean")throw Error("Conflicting settlement activity");
 if(aa.present){const {rows:[r]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_attempts) AS blocked");if(r?.blocked!==false)throw Error("Conflicting AA activity");}
 const locked=await client.query("SELECT id FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[c.jobId]);
 if(locked.rowCount!==1)throw Error("Missing locked job");
 if(prepare){
 const initial=await provider.getBlock("latest");
 if(!Number.isSafeInteger(initial?.timestamp))throw Error("Canonical time unavailable");
 deadline=initial.timestamp+240;
 }
 const candidate=await prepareRouterCandidate({pool:client,provider,routerAddress:prepare?binding.router:c.router,routerCodeHash:prepare?binding.routerCodeHash:c.routerCodeHash,vaultAddress:prepare?binding.vault:c.vault,jobId:c.jobId,sessionOwner,deadline});
 if(prepare){
 const m=candidate.typed.message;
 epoch=m.epoch;evidenceDigest=m.evidenceDigest;
 c={chainId:4663,owner:binding.owner,vault:binding.vault,router:binding.router,routerCodeHash:binding.routerCodeHash,gasWallet:binding.gasWallet,verifier:candidate.verifier,payer:m.payer,worker:m.worker,jobId:candidate.jobId,rewardWei:m.reward,maxGasWei:env.STANDARD_PRIVY_CONSENT_MAX_GAS_WEI,expiresAt:deadline};
 }
 const head=candidate.head,at={blockTag:head.number};
 if(priorConsent&&(head.timestamp<Number(priorConsent.expires_at)||head.number<=Number(priorConsent.reviewed_block)||(await provider.getBlock(Number(priorConsent.reviewed_block)))?.hash!==priorConsent.reviewed_block_hash))throw Error("Consent renewal block changed");
 if(!prepare)verifyPrivyProductionConsent({binding,consent:c,epoch,evidenceDigest,signature,now:head.timestamp});
 const [pr,wr]=await Promise.all([probePrivyPolicy({provider,env:{...env,STANDARD_PRIVY_POLICY_PROBE_ENABLED:"true"}}),probePrivyWallet({provider,env:{...env,STANDARD_PRIVY_WALLET_PROBE_ENABLED:"true"}})]);
 if(pr.rulesMatch!==true||pr.ownerMatches!==true||pr.policyDigest!==binding.policyDigest||wr.identityMatches!==true||wr.ownerMatches!==true||wr.policyMatches!==true||wr.signerMatches!==true||wr.unexported!==true||wr.active!==true||wr.notImported!==true||wr.externalIdPresent!==false||wr.walletDigest!==binding.walletDigest)throw Error("Provider snapshot changed");
 const vault=new Contract(c.vault,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const router=new Contract(c.router,[...ROUTER_ABI,"function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function gasBalances(uint256) view returns(uint256)"],provider);
 const [a,p,g,escrow,allowed,code,gasCode,balance,nonce,pending]=await Promise.all([
 vault.agents(c.payer,at),router.policy(c.payer,at),router.gasPolicies(c.payer,at),router.gasBalances(c.payer,at),
 router.recipientAllowed(c.payer,epoch,c.worker,at),
 provider.getCode(c.router,head.number),provider.getCode(c.gasWallet,head.number),provider.getBalance(c.gasWallet,head.number),
 provider.getTransactionCount(c.gasWallet,"latest"),provider.getTransactionCount(c.gasWallet,"pending")]);
 const current=await provider.getBlock("latest");
 if(!current?.hash||!Number.isSafeInteger(current.timestamp)||current.timestamp<head.timestamp||current.timestamp-head.timestamp>30||current.timestamp>=deadline||(await provider.getBlock(head.number))?.hash!==head.hash||gasCode!=="0x"||nonce!==pending||addr(p.owner)!==addr(c.owner))throw Error("Chain or nonce changed during preview");
 const caps=remainingPolicyCaps({agent:a,policy:p,timestamp:head.timestamp});
 // A retained balance is not a gas bounty. The pinned router's settle()
 // debits escrow only when a relayer is configured. Allow evidence review
 // of an exact acknowledged retained balance, never execution release.
 const retainedEscrow=env.STANDARD_PRIVY_CONSENT_RETAINED_ESCROW_WEI;
 const gasPolicyDisabled=addr(g.relayer)===ZeroAddress&&g.bounty===0n&&g.totalLimit===0n&&g.spent===0n;
 const escrowAccepted=escrow===0n||(typeof escrow==="bigint"&&escrow>0n&&num(retainedEscrow)&&BigInt(retainedEscrow)===escrow);
 const observation={
 now:head.timestamp,chainId:4663,block:head.number,blockHash:head.hash,canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,
 policyDigest:pr.policyDigest,walletDigest:wr.walletDigest,routerCodeHash:keccak256(code),epoch:String(p.epoch),policyExpiresAt:Number(p.terms.expiresAt),
 recipientAllowed:allowed,legacyGasDisabled:gasPolicyDisabled&&escrowAccepted,legacyEscrowRetainedWei:String(escrow),
 owner:a.owner,vaultOperator:a.operator,gasWallet:binding.gasWallet,verifier:p.terms.verifier,remainingRewardWei:caps.maxPaymentWei,gasWalletBalanceWei:String(balance),estimatedGasWei:null};
 const facts={binding,consent:c,epoch,evidenceDigest,candidate,observation};
 if(prepare){
 const message=privyProductionConsentMessage(facts);
 const reviewed=reviewCandidateFacts({...facts,proof:{digest:id(message)}});
 await client.query("COMMIT");
 return {status:"consent_available",consent:c,epoch,evidenceDigest,deadline,message,legacyEscrowRetainedWei:String(escrow),blockers:reviewed.blockers,paymentAuthorized:false,broadcast:false,executionReady:false};
 }
 const result=reviewPrivyProductionCandidate({...facts,signature});
 if(quote){
 if(result.proofDigest!==reservedProof.proof_digest||result.voucherDigest!==reservation.voucher_digest)throw Error("Reserved voucher changed");
 const recorded=await provider.getBlock(Number(reservedProof.reviewed_block));
 if(recorded?.hash!==reservedProof.reviewed_block_hash||recorded.timestamp!==Number(reservedProof.reviewed_at))throw Error("Recorded consent block changed");
 const {reviewReservedPrivyMainnetEnvelope}=await import("./standard-privy-production-signing.mjs");
 const checked=await reviewReservedPrivyMainnetEnvelope({provider,binding,journal:reservedProof,candidate,observation:{...observation,nonce,pendingNonce:pending,journalBlockCanonical:true,journalBlockHash:recorded.hash},verifierSignature,reservation,env});
 if(stage){
 if(env.STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED!=="true"||env.STANDARD_PRIVY_ATTEMPT_STAGE_ACK!=="journal-only-v1"||env.STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED==="true")throw Error("Attempt staging disabled");
 const fresh=await provider.getBlock("latest");
 if(!fresh?.hash||!Number.isSafeInteger(fresh.timestamp)||fresh.timestamp<head.timestamp||fresh.timestamp-head.timestamp>15||
 fresh.timestamp<Number(reservation.reserved_at)||Number(reservation.deadline)-fresh.timestamp<30||
 (await provider.getBlock(head.number))?.hash!==head.hash||
 (await provider.getBlock(fresh.number))?.hash!==fresh.hash||
 await provider.getTransactionCount(c.gasWallet,"latest")!==checked.nonce||
 await provider.getTransactionCount(c.gasWallet,"pending")!==checked.nonce)throw Error("Attempt observation stale");
 const inserted=await client.query("INSERT INTO nevo_robinhood.privy_execution_attempts(job_id,proof_digest,gas_wallet,nonce,envelope_digest,maximum_fee_wei,prepared_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[c.jobId,checked.proofDigest,addr(c.gasWallet),checked.nonce,checked.envelopeDigest,checked.maximumGasWei,fresh.timestamp]);
 if(inserted.rowCount!==1)throw Error("Attempt not persisted");
 }
 await client.query("COMMIT");
 return {...checked,status:stage?"mainnet_attempt_staged_unsigned":"locked_mainnet_envelope_reviewed",retryAllowed:false};
 }
 if(reserve){
 // Keep sufficient time to verify and stage later; never reserve on an
 // unfunded wallet or an unacknowledged retained legacy balance.
 if(result.proofDigest!==reservedProof.proof_digest||String(escrow)!==env.STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI||balance<BigInt(c.maxGasWei)||deadline-current.timestamp<60)throw Error("Reservation funding, escrow or deadline unavailable");
 const fresh=await provider.getBlock("latest");
 if(!fresh?.hash||!Number.isSafeInteger(fresh.timestamp)||fresh.timestamp<head.timestamp||fresh.timestamp-head.timestamp>30||deadline-fresh.timestamp<60)throw Error("Reservation observation stale");
 const policy=await router.policy(c.payer,{blockTag:fresh.number});
 if(String(policy.epoch)!==epoch||addr(policy.owner)!==addr(c.owner)||addr(policy.terms.verifier)!==addr(c.verifier)||policy.terms.expiresAt<BigInt(deadline)||
 (await provider.getBlock(fresh.number))?.hash!==fresh.hash||(await provider.getBlock(head.number))?.hash!==head.hash||
 (await provider.getBlock(Number(reservedProof.reviewed_block)))?.hash!==reservedProof.reviewed_block_hash||
 await provider.getTransactionCount(c.gasWallet,"pending")!==nonce)throw Error("Reservation facts changed");
 const inserted=await client.query("INSERT INTO nevo_robinhood.privy_voucher_reservations(job_id,proof_digest,voucher_digest,reserved_at,deadline,maximum_fee_wei) VALUES($1,$2,$3,$4,$5,$6)",[c.jobId,result.proofDigest,result.voucherDigest,fresh.timestamp,deadline,c.maxGasWei]);
 if(inserted.rowCount!==1)throw Error("Voucher reservation not persisted");
 await client.query("COMMIT");
 return {status:"production_voucher_reserved_unsigned",jobId:c.jobId,proofDigest:result.proofDigest,voucherDigest:result.voucherDigest,deadline,paymentAuthorized:false,broadcast:false,executionReady:false,mainnetFeeBoundVerified:false,retryAllowed:false};
 }
 if(persist){
 const latest=await provider.getBlock("latest");
 if(!latest?.hash||!Number.isSafeInteger(latest.timestamp)||latest.timestamp<head.timestamp||latest.timestamp-head.timestamp>30||latest.timestamp>=deadline||latest.timestamp>=c.expiresAt)throw Error("Consent review stale");
 const fresh=await router.policy(c.payer,{blockTag:latest.number});
 if(String(fresh.epoch)!==epoch||addr(fresh.owner)!==addr(c.owner)||addr(fresh.terms.verifier)!==addr(c.verifier)||fresh.terms.expiresAt<BigInt(deadline)||(await provider.getBlock(latest.number))?.hash!==latest.hash||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Policy changed before consent persistence");
 const saved=await client.query("INSERT INTO nevo_robinhood.privy_production_consents(job_id,payer_agent,epoch,evidence_digest,consent,signature,proof_digest,policy_digest,wallet_digest,reviewed_block,reviewed_block_hash,reviewed_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",[c.jobId,c.payer,epoch,evidenceDigest,JSON.stringify(c),signature.toLowerCase(),result.proofDigest,binding.policyDigest,binding.walletDigest,head.number,head.hash,head.timestamp,c.expiresAt]);
 if(saved.rowCount!==1)throw Error("Consent evidence not persisted");
 }
 await client.query("COMMIT");
 return persist?{...result,status:"production_consent_recorded",blockers:result.blockers.filter(x=>x!=="locked_production_consent_journal_required"),paymentAuthorized:false,broadcast:false,executionReady:false}:result;
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
