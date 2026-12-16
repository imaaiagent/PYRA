import {getAddress,verifyMessage,id,TypedDataEncoder} from "ethers";
import {routerTypedData} from "./router-settlement.mjs";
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
