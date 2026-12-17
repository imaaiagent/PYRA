// Exact-job browser input boundary. Never accept a caller's binding, consent,
// reward, fee, wallet identity, policy, evidence, or unsigned transaction.
import {getAddress} from "ethers";
const signature=x=>typeof x==="string"&&/^0x[0-9a-fA-F]{130}$/.test(x);
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const tables=["protocol_fee_successor_proposals","protocol_fee_generation_cutovers","protocol_fee_generation_authorizations","protocol_fee_generation_attempts","protocol_fee_generation_vouchers","protocol_fee_generation_hashes","protocol_fee_generation_outcomes"];
export function recoveryAuthorizationConfigured(env={}){
 return env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED==="true"&&env.VERION_GENERATION_EXECUTION_RELEASE==="generation2-exact-job-v1"&&env.VERION_GENERATION_SCHEMA_INSTALL_ENABLED!=="true"&&env.VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED!=="true"&&env.SETTLEMENT_PAUSED==="true"&&env.PAYMENT_EXECUTION_ENABLED==="false"&&env.SETTLEMENT_EXECUTION_ENABLED==="false";
}
// The schema-only migration deliberately installs an ALWAYS freeze trigger.
// Even if the web feature flag is enabled, never request a live signature
// while the schema is frozen, incomplete, or missing its exact-job fence. Deployment/worker activation
// is a separate release requirement, not proved by this configuration.
export async function recoveryAuthorizationAvailable(client,env){
 if(!recoveryAuthorizationConfigured(env))return false;
 const {rows}=await client.query("SELECT r.relname AS name, EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=r.oid AND t.tgname='a00_generation_schema_only') AS frozen, EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=r.oid AND t.tgname='a00_generation_exact_job' AND t.tgenabled='A' AND t.tgtype=7 AND t.tgfoid=to_regprocedure('nevo_robinhood.guard_generation_exact_job()')) AS scoped FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='nevo_robinhood' AND r.relkind='r' AND r.relname=ANY($1::text[])",[tables]);
 return rows.length===tables.length&&tables.every(name=>rows.some(r=>r.name===name&&r.frozen===false&&r.scoped===true));
}
export function recoverySignatureInput(input){
 if(!input||Object.keys(input).sort().join(",")!=="consentSignature,deadline,identitySignature,proofDigest,releaseSignature,voucherDigest"||!Number.isSafeInteger(input.deadline)||input.deadline<=0||![input.identitySignature,input.consentSignature,input.releaseSignature].every(signature)||![input.proofDigest,input.voucherDigest].every(hash))throw Error("Invalid recovery signatures");
 return input;
}
export function recoverySigningPrompt(preview,owner){
 if(preview.status!=="fee_authorization_preview_only"||getAddress(preview.binding.owner)!==getAddress(owner)||preview.paymentAuthorized!==false||preview.broadcast!==false)throw Error("Invalid recovery preview");
 return {status:"fee_recovery_signing_prompt",jobId:preview.jobId,owner:getAddress(owner),deadline:preview.deadline,proofDigest:preview.terms.proofDigest,voucherDigest:preview.voucherDigest,payerAgent:preview.consent.payer,workerAgent:preview.consent.worker,rewardWei:preview.terms.rewardWei,feeWei:preview.terms.feeWei,maxGasWei:preview.terms.maxGasWei,maxTotalWei:preview.terms.maxTotalWei,messages:{identity:preview.identityMessage,consent:preview.consentMessage,release:preview.releaseMessage},paymentAuthorized:false,broadcast:false,retryAllowed:false};
}
export function assembleRecoveryPackage(preview,input){
 recoverySignatureInput(input);
 if(preview.status!=="fee_authorization_preview_only"||input.deadline!==preview.deadline||input.proofDigest!==preview.terms.proofDigest||input.voucherDigest!==preview.voucherDigest)throw Error("Recovery prompt changed");
 return {ownerReview:{binding:preview.binding,legacy:preview.legacy,expiresAt:preview.expiresAt,signature:input.identitySignature.toLowerCase()},consent:preview.consent,feeTerms:preview.feeTerms,epoch:preview.epoch,evidenceDigest:preview.evidenceDigest,deadline:preview.deadline,ownerSignature:input.consentSignature.toLowerCase(),approval:{terms:preview.terms,signature:input.releaseSignature.toLowerCase()}};
}
