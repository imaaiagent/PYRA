import {isDeepStrictEqual} from "node:util";
import {normalizeFeeIdentity,verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {preflightFeePilot} from "./protocol-fee-pilot-preflight.mjs";
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,providerEnforcementVerified:false};
const deny=()=>Error("Fee owner identity review blocked");
// Explicit review of an externally supplied owner message signature only.
// No signing, journal insertion, funding, payment or provider POST.
// A fresh preview is mandatory; never trust a caller-supplied wallet snapshot.
export function verifyFeeOwnerReviewPackage({preview,package:pkg,now}){
 if(preview?.status!=="fee_identity_preview_observed"||preview.walletUnfundedObserved!==true||!pkg||Object.keys(pkg).sort().join(",")!=="binding,expiresAt,legacy,signature"||!Number.isSafeInteger(now)||!Number.isSafeInteger(preview.expiresAt)||!Number.isSafeInteger(pkg.expiresAt)||pkg.expiresAt>preview.expiresAt||pkg.expiresAt<=now||pkg.expiresAt-now>240)throw deny();
 const b=normalizeFeeIdentity(pkg.binding,pkg.legacy),expected=normalizeFeeIdentity(preview.binding,preview.legacy);
 if(!isDeepStrictEqual(b,expected)||!isDeepStrictEqual(pkg.legacy,preview.legacy))throw deny();
 const r=verifyFeeWalletReview({binding:b,legacy:preview.legacy,expiresAt:pkg.expiresAt,signature:pkg.signature,now});
 return {...closed,status:"fee_owner_review_signature_verified_only",jobId:b.jobId,reviewDigest:r.reviewDigest,expiresAt:pkg.expiresAt,journalPersisted:false};
}
export async function reviewFeeOwnerIdentity({pool,provider,env={},package:pkg,fetchImpl=globalThis.fetch}){
 if(env.VERION_PROTOCOL_FEE_OWNER_REVIEW_VERIFY_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED==="true")return {...closed,status:"disabled"};
 try{
 const preview=await preflightFeePilot({pool,provider,env:{...env,VERION_PROTOCOL_FEE_IDENTITY_PREVIEW_ENABLED:"true"},fetchImpl,identityOnly:true});
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.timestamp)||!Number.isSafeInteger(head.number)||(await provider.getNetwork()).chainId!==4663n||(await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
 return verifyFeeOwnerReviewPackage({preview,package:pkg,now:head.timestamp});
 }catch{return {...closed,status:"fee_owner_review_blocked"};}
}
