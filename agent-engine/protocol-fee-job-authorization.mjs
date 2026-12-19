// Shared per-job authorization review; no signer, persistence or execution.
// Scope must be independently reconstructed from trusted job/identity rows,
// canonical router policy and a reviewed wallet nonce, never a browser body.
import {getAddress,id,verifyMessage,TypedDataEncoder} from "ethers";
import {isDeepStrictEqual} from "node:util";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {normalizeFeeIdentity,feeWalletReviewMessage,verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {protocolFeeConsentMessage,verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {quoteVerionProtocolFee} from "./protocol-fee-quote.mjs";
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Job fee authorization review blocked");
const positive=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const keys=(o,k)=>o&&Object.keys(o).sort().join(",")===k;
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,productionActivated:false,retryAllowed:false};
const env={VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash,VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury};
function facts(scope,now){
 if(!scope||!Number.isSafeInteger(now)||now<=0||!Number.isSafeInteger(scope.deadline)||scope.deadline<=now||scope.deadline-now>300||!Number.isSafeInteger(scope.nonce)||scope.nonce<0||![scope.workerAgent,scope.epoch,scope.maxGasWei,scope.maxTotalWei].every(positive)||!hash(scope.evidenceDigest))throw deny();
 const binding=normalizeFeeIdentity(scope.binding,scope.legacy);
 if(scope.workerAgent===binding.agentId)throw deny();
 const quote=quoteVerionProtocolFee({rewardWei:binding.rewardWei,maxNetworkFeeWei:scope.maxGasWei,maxTotalWei:scope.maxTotalWei,treasuryAddress:d.treasury});
 if(!quote.withinOwnerCap||quote.platformFeeWei!==binding.feeWei||quote.maximumTotalWei!==scope.maxTotalWei)throw deny();
 const consent={chainId:4663,owner:binding.owner,vault:binding.vault,router:binding.router,routerCodeHash:binding.routerCodeHash,gasWallet:binding.gasWallet,verifier:addr(scope.verifier),jobId:binding.jobId,payer:binding.agentId,worker:scope.workerAgent,rewardWei:binding.rewardWei,maxGasWei:scope.maxGasWei,expiresAt:scope.deadline};
 const feeTerms={routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasuryAddress:d.treasury,feeBps:20,feeWei:binding.feeWei,maxTotalWei:scope.maxTotalWei};
 const typed=routerTypedData({routerAddress:d.router,job:{id:binding.jobId,payer_agent:binding.agentId,worker_agent:scope.workerAgent,reward_wei:binding.rewardWei,result_digest:scope.evidenceDigest.slice(2)},epoch:scope.epoch,deadline:scope.deadline});
 const consentMessage=protocolFeeConsentMessage({binding,consent,epoch:scope.epoch,evidenceDigest:scope.evidenceDigest,feeTerms,env});
 const terms={jobId:binding.jobId,chainId:4663,wallet:binding.gasWallet,rewardWei:binding.rewardWei,feeWei:binding.feeWei,proofDigest:id(consentMessage),voucherDigest:typed.digest,maxGasWei:scope.maxGasWei,maxTotalWei:scope.maxTotalWei,nonce:scope.nonce,expiresAt:scope.deadline};
 return {binding,consent,feeTerms,typed,terms,consentMessage};
}
function reviewMessage(f){
 // A distinct non-live review domain; the existing pinned pilot release
 // verifier must never accept these signatures as execution authority.
 return ["VERION per-job settlement review v1","Chain: 4663","Job: "+f.terms.jobId,"Payer agent: "+f.consent.payer,"Worker agent: "+f.consent.worker,"Fee wallet: "+f.terms.wallet,"Owner consent digest: "+f.terms.proofDigest,"Verifier voucher digest: "+f.terms.voucherDigest,"Reward wei: "+f.terms.rewardWei,"Protocol fee wei: "+f.terms.feeWei,"Maximum network fee wei: "+f.terms.maxGasWei,"Maximum total wei: "+f.terms.maxTotalWei,"Wallet nonce: "+f.terms.nonce,"Expiry: "+f.terms.expiresAt,"Review only. No live execution, funding, retry or broadcast."].join("\n");
}
export function buildJobFeeReview({scope,candidate,gasWalletBalanceWei,now}={}){
 const f=facts(scope,now);
 if(scope.deadline-now<=60||candidate?.jobId!==f.binding.jobId||addr(candidate.owner)!==f.binding.owner||addr(candidate.verifier)!==f.consent.verifier||candidate.head?.timestamp!==now||!Number.isSafeInteger(candidate.head.number)||candidate.head.number<1||candidate.typed?.digest!==f.typed.digest||TypedDataEncoder.hash(candidate.typed.domain,candidate.typed.types,candidate.typed.message)!==f.typed.digest||typeof gasWalletBalanceWei!=="bigint"||gasWalletBalanceWei<BigInt(f.terms.maxGasWei)+BigInt(f.terms.feeWei))throw deny();
 return {...closed,status:"job_fee_review_preview",jobId:f.binding.jobId,block:candidate.head.number,expiresAt:scope.deadline,binding:f.binding,legacy:scope.legacy,consent:f.consent,feeTerms:f.feeTerms,epoch:scope.epoch,evidenceDigest:scope.evidenceDigest,deadline:scope.deadline,terms:f.terms,identityMessage:feeWalletReviewMessage({binding:f.binding,legacy:scope.legacy,expiresAt:scope.deadline}),consentMessage:f.consentMessage,releaseMessage:reviewMessage(f),voucherDigest:f.typed.digest,verifierAddress:f.consent.verifier,requiresIndependentVerifierVoucher:true,requiresFreshOwnerApproval:true,proposedWalletFundingCapWei:String(BigInt(f.terms.maxGasWei)+BigInt(f.terms.feeWei))};
}
export function verifyJobFeeReview({scope,pkg,now}={}){
 const f=facts(scope,now);
 if(!keys(pkg,"approval,consent,deadline,epoch,evidenceDigest,feeTerms,ownerReview,ownerSignature")||!keys(pkg.ownerReview,"binding,expiresAt,legacy,signature")||!keys(pkg.approval,"signature,terms")||pkg.deadline!==scope.deadline||pkg.epoch!==scope.epoch||pkg.evidenceDigest!==scope.evidenceDigest||pkg.ownerReview.expiresAt!==scope.deadline||!isDeepStrictEqual(pkg.ownerReview.legacy,scope.legacy)||!isDeepStrictEqual(pkg.consent,f.consent)||!isDeepStrictEqual(pkg.feeTerms,f.feeTerms)||!isDeepStrictEqual(pkg.approval.terms,f.terms))throw deny();
 const identity=verifyFeeWalletReview({binding:pkg.ownerReview.binding,legacy:pkg.ownerReview.legacy,expiresAt:pkg.ownerReview.expiresAt,signature:pkg.ownerReview.signature,now});
 if(!isDeepStrictEqual(identity.binding,f.binding))throw deny();
 const proof=verifyProtocolFeeConsent({binding:f.binding,consent:pkg.consent,epoch:pkg.epoch,evidenceDigest:pkg.evidenceDigest,feeTerms:pkg.feeTerms,signature:pkg.ownerSignature,now,env});
 if(proof.proofDigest!==f.terms.proofDigest||!/^0x[0-9a-f]{130}$/i.test(pkg.approval.signature||"")||addr(verifyMessage(reviewMessage(f),pkg.approval.signature))!==f.binding.owner)throw deny();
 return {...closed,status:"job_fee_review_verified_only",jobId:f.binding.jobId,proofDigest:proof.proofDigest,voucherDigest:f.typed.digest,deadline:scope.deadline};
}
