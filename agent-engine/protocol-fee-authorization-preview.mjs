import {id,getAddress} from "ethers";
import {readFileSync} from "node:fs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {normalizeFeeIdentity,feeWalletReviewMessage} from "./protocol-fee-wallet-binding.mjs";
import {protocolFeeConsentMessage} from "./protocol-fee-consent.mjs";
import {feePilotReleaseMessage} from "./protocol-fee-one-shot-pilot.mjs";
import {routerTypedData} from "./router-settlement.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Fee authorization preview blocked");
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,productionActivated:false};
// Proposed pilot caps only. Generating messages never grants authorization.
// No signature, private key, provider call, DB write or voucher issuance.
export function buildFeeAuthorizationPreview({binding,legacy,candidate,nonce,gasWalletBalanceWei,now}={}){
 const b=normalizeFeeIdentity(binding,legacy),m=candidate?.typed?.message;
 const maxGasWei="10000000000000",maxTotalWei="20020000000000";
 if(b.jobId!==target.jobId||b.agentId!==target.payerAgent||b.rewardWei!==target.rewardWei||b.feeWei!==target.feeWei||b.gasWallet!==addr(target.feeWalletAddress)||b.walletId!=="qqc98bqwoawn60bpp44dd3v0"||b.policyId!=="bh3pwdxt5thtew4k8jjvk697"||b.signerId!=="f1ojsx51vsmz3tfzyk7spy5k"||candidate.jobId!==target.jobId||addr(candidate.owner)!==b.owner||!Number.isSafeInteger(now)||now!==candidate.head?.timestamp||!Number.isSafeInteger(nonce)||nonce!==0||typeof gasWalletBalanceWei!=="bigint"||gasWalletBalanceWei<BigInt(maxGasWei)+BigInt(target.feeWei))throw deny();
 const deadline=Number(m.deadline);
 if(!Number.isSafeInteger(deadline)||deadline<=now+60||deadline>now+180||m.payer!==target.payerAgent||m.worker!==target.workerAgent||m.reward!==target.rewardWei||m.evidenceDigest!==target.evidenceDigest)throw deny();
 const typed=routerTypedData({routerAddress:d.router,job:{id:target.jobId,payer_agent:target.payerAgent,worker_agent:target.workerAgent,reward_wei:target.rewardWei,result_digest:target.evidenceDigest.slice(2)},epoch:m.epoch,deadline});
 if(typed.digest!==candidate.typed.digest)throw deny();
 const consent={chainId:4663,owner:b.owner,vault:b.vault,router:b.router,routerCodeHash:b.routerCodeHash,gasWallet:b.gasWallet,verifier:addr(candidate.verifier),jobId:target.jobId,payer:target.payerAgent,worker:target.workerAgent,rewardWei:target.rewardWei,maxGasWei,expiresAt:deadline};
 const feeTerms={routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasuryAddress:d.treasury,feeBps:20,feeWei:target.feeWei,maxTotalWei};
 const env={VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash,VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury};
 const consentMessage=protocolFeeConsentMessage({binding:b,consent,epoch:m.epoch,evidenceDigest:target.evidenceDigest,feeTerms,env});
 const terms={jobId:target.jobId,chainId:4663,wallet:b.gasWallet,rewardWei:target.rewardWei,feeWei:target.feeWei,proofDigest:id(consentMessage),voucherDigest:typed.digest,maxGasWei,maxTotalWei,nonce,expiresAt:deadline};
 return {...closed,status:"fee_authorization_preview_only",jobId:target.jobId,block:candidate.head.number,expiresAt:deadline,binding:b,legacy,consent,feeTerms,epoch:m.epoch,evidenceDigest:target.evidenceDigest,deadline,terms,identityMessage:feeWalletReviewMessage({binding:b,legacy,expiresAt:deadline}),consentMessage,releaseMessage:feePilotReleaseMessage(terms),voucherDigest:typed.digest,verifierAddress:consent.verifier,requiresIndependentVerifierVoucher:true,requiresFreshOwnerApproval:true,proposedWalletFundingCapWei:String(BigInt(maxGasWei)+BigInt(target.feeWei))};
}
