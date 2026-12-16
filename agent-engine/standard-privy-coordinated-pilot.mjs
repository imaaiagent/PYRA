import {getAddress} from "ethers";
import {issuePrivyWorkerHandoff} from "./standard-privy-handoff.mjs";
import {executePrivyPaymentOnce} from "./standard-privy-payment-execution.mjs";
import {reconcilePrivyAccounting} from "./standard-privy-accounting.mjs";
import {verifyPrivyProductionConsent,readSettlementIdentity} from "./standard-settlement-identity.mjs";
import {auditStandardMainnetFeeReceipt,probeStandardMainnetFee,previewStandardMainnetBudget,reviewDynamicGasBudget} from "./standard-mainnet-fee.mjs";
const base={paymentAuthorized:false,broadcast:false,retryAllowed:false};
const addr=x=>getAddress(x).toLowerCase(),digest=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const positive=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x);
const oldFlags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED","STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED","STANDARD_PRIVY_CONSENT_UI_ENABLED","STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED"];
// Read-only readiness evidence; never signs, reserves, or writes.
export async function reviewPrivyPilotBudget({provider,env=process.env}){
 if(env.STANDARD_PRIVY_PILOT_BUDGET_REVIEW_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||oldFlags.some(k=>env[k]==="true"))return {...base,status:"disabled"};
 try{
 const args={provider,txHash:env.STANDARD_PRIVY_FEE_REFERENCE_TX_HASH,proposedGasCapWei:env.STANDARD_PRIVY_CONSENT_MAX_GAS_WEI};
 const [reference,components]=await Promise.all([previewStandardMainnetBudget(args),probeStandardMainnetFee({provider,router:env.ROUTER_ADDRESS,vault:env.ROBINHOOD_VAULT_ADDRESS,routerCodeHash:env.ROUTER_CODE_HASH})]);
 const dynamic=env.STANDARD_PRIVY_OBSERVED_SETTLEMENT_GAS_UNITS?await reviewDynamicGasBudget({provider,gasWallet:env.STANDARD_PRIVY_TEST_WALLET_ADDRESS,observedSettlementGasUnits:env.STANDARD_PRIVY_OBSERVED_SETTLEMENT_GAS_UNITS,ownerGasCapWei:env.STANDARD_PRIVY_CONSENT_MAX_GAS_WEI,adaptiveFeeCap:env.STANDARD_PRIVY_ADAPTIVE_FEE_CAP_ENABLED==="true"}):null;
 return {...base,status:dynamic?(components.status==="fee_components_observed"?dynamic.status:"fee_components_unavailable"):(components.status==="fee_components_observed"&&reference.referenceWithinProposedCap?"reference_budget_passed":"reference_budget_blocked"),reference,components,dynamic};
 }catch{return {...base,status:"reference_budget_unavailable"};}
}
export function coordinatedPilotGate(env,role){
 return env.STANDARD_PRIVY_COORDINATED_PILOT_ENABLED==="true"&&env.STANDARD_PRIVY_COORDINATED_PILOT_ACK==="one-approved-job-v1"&&
 env.STANDARD_PRIVY_HANDOFF_ROLE===role&&["verifier","payment"].includes(role)&&env.SETTLEMENT_PAUSED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&
 env.STANDARD_PRIVY_CREDENTIAL_SCOPE==="read_only"&&uuid(env.STANDARD_PRIVY_TEST_JOB_ID)&&env.STANDARD_PRIVY_LIVE_JOB_APPROVAL_ID===env.STANDARD_PRIVY_TEST_JOB_ID&&
 positive(env.STANDARD_PRIVY_TEST_AGENT_ID)&&positive(env.STANDARD_PRIVY_LIVE_WORKER_AGENT_ID)&&env.STANDARD_PRIVY_TEST_AGENT_ID!==env.STANDARD_PRIVY_LIVE_WORKER_AGENT_ID&&
 positive(env.STANDARD_PRIVY_LIVE_REWARD_WEI)&&positive(env.STANDARD_PRIVY_LIVE_MAX_GAS_WEI)&&env.STANDARD_PRIVY_LIVE_MAX_GAS_WEI===env.STANDARD_PRIVY_CONSENT_MAX_GAS_WEI&&
 /^[1-9][0-9]{0,9}$/.test(env.STANDARD_PRIVY_OBSERVED_SETTLEMENT_GAS_UNITS||"")&&positive(env.STANDARD_PRIVY_LIVE_POLICY_EPOCH)&&digest(env.STANDARD_PRIVY_LIVE_EVIDENCE_DIGEST)&&digest(env.STANDARD_PRIVY_FEE_REFERENCE_TX_HASH)&&
 digest(env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST)&&positive(env.STANDARD_PRIVY_LIVE_APPROVAL_EXPIRES_AT)&&
 /^(0|[1-9][0-9]{0,77})$/.test(env.STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI||"")&&env.STANDARD_PRIVY_CONSENT_RETAINED_ESCROW_WEI===env.STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI&&
 env.STANDARD_PRIVY_LIVE_REVERT_FEE_ACK==="true"&&env.STANDARD_PRIVY_LIVE_FEE_MODEL_ACK==="nitro-total-gas-v1"&&
 !oldFlags.some(k=>env[k]==="true")&&!env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST&&!env.STANDARD_PRIVY_LIVE_JOB_APPROVAL_PROOF_DIGEST&&
 !env.OPERATOR_PRIVATE_KEY&&!env.SETTLEMENT_OPERATOR_PRIVATE_KEY&&!env.SETTLEMENT_OPERATOR_KEYS_JSON&&!env.ROUTER_RELAYER_PRIVATE_KEY&&
 (role==="verifier"?!!env.ROUTER_VERIFIER_PRIVATE_KEY&&!env.STANDARD_PRIVY_RUNTIME_AUTH_KEY&&!env.STANDARD_PRIVY_RUNTIME_APP_SECRET&&!env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY:
 !env.ROUTER_VERIFIER_PRIVATE_KEY&&!!env.STANDARD_PRIVY_RUNTIME_AUTH_KEY&&!!env.STANDARD_PRIVY_RUNTIME_APP_SECRET&&!!env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY);
}
export function matchesApprovedPilot(row,env){
 try{
 const c=row.consent;
 return digest(row.proof_digest)&&row.job_id===env.STANDARD_PRIVY_TEST_JOB_ID&&c.jobId===row.job_id&&c.chainId===4663&&
 String(row.payer_agent)===env.STANDARD_PRIVY_TEST_AGENT_ID&&c.payer===env.STANDARD_PRIVY_TEST_AGENT_ID&&c.worker===env.STANDARD_PRIVY_LIVE_WORKER_AGENT_ID&&
 c.rewardWei===env.STANDARD_PRIVY_LIVE_REWARD_WEI&&c.maxGasWei===env.STANDARD_PRIVY_LIVE_MAX_GAS_WEI&&
 String(row.epoch)===env.STANDARD_PRIVY_LIVE_POLICY_EPOCH&&row.evidence_digest===env.STANDARD_PRIVY_LIVE_EVIDENCE_DIGEST&&
 addr(c.owner)===addr(env.ROUTER_TEST_OWNER)&&addr(c.gasWallet)===addr(env.STANDARD_PRIVY_TEST_WALLET_ADDRESS)&&addr(c.router)===addr(env.ROUTER_ADDRESS)&&
 addr(c.vault)===addr(env.ROBINHOOD_VAULT_ADDRESS)&&c.routerCodeHash===env.ROUTER_CODE_HASH&&addr(c.verifier)===addr(env.ROUTER_VERIFIER_ADDRESS)&&
 row.policy_digest===env.STANDARD_PRIVY_REVIEWED_POLICY_DIGEST&&row.wallet_digest===env.STANDARD_PRIVY_REVIEWED_WALLET_DIGEST&&
 Number.isSafeInteger(c.expiresAt)&&String(c.expiresAt)===String(row.expires_at)&&c.expiresAt<=Number(env.STANDARD_PRIVY_LIVE_APPROVAL_EXPIRES_AT);
 }catch{return false;}
}
function selectedEnv(env,row){
 return {...env,STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:row.proof_digest,STANDARD_PRIVY_LIVE_JOB_APPROVAL_PROOF_DIGEST:row.proof_digest,
 STANDARD_PRIVY_HANDOFF_ENABLED:"true",STANDARD_PRIVY_HANDOFF_ACK:"encrypted-voucher-only-v1",STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED:"true"};
}
// Select the latest signed proof for the single, explicitly approved job.
// No new job discovery, no unsigned consent, no retry after reservation or
// attempt. Existing locked primitives still verify signature and chain.
export async function runCoordinatedPrivyPilot({pool,provider,env=process.env,role,fetchImpl}){
 if(!coordinatedPilotGate(env,role)||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)return {...base,status:"disabled"};
 try{
 const {rows:[row]}=await pool.query("SELECT c.*,r.proof_digest AS reserved_proof,h.proof_digest AS handoff_proof,a.proof_digest AS attempt_proof FROM nevo_robinhood.privy_production_consents c LEFT JOIN nevo_robinhood.privy_voucher_reservations r ON r.job_id=c.job_id LEFT JOIN nevo_robinhood.privy_voucher_handoffs h ON h.job_id=c.job_id LEFT JOIN nevo_robinhood.privy_execution_attempts a ON a.job_id=c.job_id WHERE c.job_id=$1 ORDER BY c.reviewed_at DESC LIMIT 1",[env.STANDARD_PRIVY_TEST_JOB_ID]);
 if(!row)return {...base,status:"awaiting_owner_consent"};
 if(!matchesApprovedPilot(row,env))return {...base,status:"consent_scope_mismatch"};
 const selected=selectedEnv(env,row);
 if(row.attempt_proof){
 if(role!=="payment"||row.attempt_proof!==row.proof_digest||row.reserved_proof!==row.proof_digest||row.handoff_proof!==row.proof_digest)return {...base,status:"attempt_exists"};
 // Recovery may continue after consent expiry, but never signs/submits.
 const {STANDARD_PRIVY_RUNTIME_AUTH_KEY,STANDARD_PRIVY_RUNTIME_APP_SECRET,STANDARD_PRIVY_HANDOFF_PRIVATE_KEY,...ro}=selected;
 return reconcilePrivyAccounting({pool,provider,env:{...ro,STANDARD_PRIVY_ACCOUNTING_ENABLED:"true",STANDARD_PRIVY_ACCOUNTING_ACK:"canonical-receipt-only-v1",STANDARD_PRIVY_JOURNAL_RECOVERY_ENABLED:"true",STANDARD_PRIVY_RECEIPT_REVIEW_ENABLED:"true"}});
 }
 if(role==="verifier"&&row.reserved_proof)return {...base,status:row.handoff_proof?"handoff_exists":"reservation_unresolved"};
 if(role==="payment"&&(!row.reserved_proof||!row.handoff_proof))return {...base,status:"awaiting_encrypted_handoff"};
 if(role==="payment"&&(row.reserved_proof!==row.proof_digest||row.handoff_proof!==row.proof_digest))return {...base,status:"handoff_scope_mismatch"};
 const head=await provider.getBlock("latest"),recorded=await provider.getBlock(Number(row.reviewed_block));
 if((await provider.getNetwork()).chainId!==4663n||!head?.hash||!Number.isSafeInteger(head.timestamp)||head.timestamp>=Number(env.STANDARD_PRIVY_LIVE_APPROVAL_EXPIRES_AT)||
 row.consent.expiresAt-head.timestamp<(role==="verifier"?100:45)||recorded?.hash!==row.reviewed_block_hash||recorded.timestamp!==Number(row.reviewed_at))return {...base,status:"consent_expired_or_stale"};
 const binding=await readSettlementIdentity({client:pool,agentId:env.STANDARD_PRIVY_TEST_AGENT_ID});
 if(binding?.provider!=="privy"||binding.owner!==addr(row.consent.owner)||binding.policyDigest!==row.policy_digest||binding.walletDigest!==row.wallet_digest||
 verifyPrivyProductionConsent({binding,consent:row.consent,epoch:String(row.epoch),evidenceDigest:row.evidence_digest,signature:row.signature,now:head.timestamp}).digest!==row.proof_digest)return {...base,status:"consent_invalid"};
 if(role==="verifier"){
 const [receipt,model,balance]=await Promise.all([auditStandardMainnetFeeReceipt({provider,txHash:env.STANDARD_PRIVY_FEE_REFERENCE_TX_HASH}),probeStandardMainnetFee({provider,router:binding.router,vault:binding.vault,routerCodeHash:binding.routerCodeHash}),provider.getBalance(row.consent.gasWallet,"pending")]);
 if(!receipt.receiptWithinCap||model.status!=="fee_components_observed"||balance<BigInt(row.consent.maxGasWei))return {...base,status:"fee_model_or_funding_unavailable"};
 const dynamic=await reviewDynamicGasBudget({provider,gasWallet:row.consent.gasWallet,observedSettlementGasUnits:env.STANDARD_PRIVY_OBSERVED_SETTLEMENT_GAS_UNITS,ownerGasCapWei:row.consent.maxGasWei,adaptiveFeeCap:env.STANDARD_PRIVY_ADAPTIVE_FEE_CAP_ENABLED==="true"});
 if(dynamic.status!=="planning_budget_covered")return {...base,...dynamic,reservationCreated:false};
 const fresh=await provider.getBlock("latest");
 if(!fresh?.hash||fresh.timestamp>=Number(env.STANDARD_PRIVY_LIVE_APPROVAL_EXPIRES_AT)||row.consent.expiresAt-fresh.timestamp<100)return {...base,status:"consent_expired_or_stale"};
 return issuePrivyWorkerHandoff({pool,provider,env:{...selected,STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED:"true",STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ACK:"exact-job-verifier-v1",STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"true",STANDARD_PRIVY_VOUCHER_RESERVATION_ACK:"reserve-only-v1",STANDARD_PRIVY_ACCOUNTING_ENABLED:"false"}});
 }
 return executePrivyPaymentOnce({pool,provider,fetchImpl,env:{...selected,STANDARD_PRIVY_CREDENTIAL_SCOPE:"full_access",STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED:"true",STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ACK:"exact-job-sign-and-submit-v1",STANDARD_PRIVY_LIVE_BROADCAST_ENABLED:"true"}});
 }catch{return {...base,status:"coordinated_pilot_blocked"};}
}
