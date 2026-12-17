import {getAddress} from "ethers";
import {readFileSync} from "node:fs";
import {normalizeFeeIdentity} from "./protocol-fee-wallet-binding.mjs";
import {feePilotReleaseMessage} from "./protocol-fee-one-shot-pilot.mjs";
import {buildJobFeeReview} from "./protocol-fee-job-authorization.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Fee authorization preview blocked");
// The existing production pilot retains every original identity, reward,
// nonce and budget restriction. Shared per-job review does not relax it.
export function buildFeeAuthorizationPreview({binding,legacy,candidate,nonce,gasWalletBalanceWei,now}={}){
 const b=normalizeFeeIdentity(binding,legacy),m=candidate?.typed?.message;
 const maxGasWei="10000000000000",maxTotalWei="20020000000000";
 if(b.jobId!==target.jobId||b.agentId!==target.payerAgent||b.rewardWei!==target.rewardWei||b.feeWei!==target.feeWei||b.gasWallet!==addr(target.feeWalletAddress)||b.walletId!=="qqc98bqwoawn60bpp44dd3v0"||b.policyId!=="bh3pwdxt5thtew4k8jjvk697"||b.signerId!=="f1ojsx51vsmz3tfzyk7spy5k"||candidate.jobId!==target.jobId||addr(candidate.owner)!==b.owner||!Number.isSafeInteger(now)||now!==candidate.head?.timestamp||!Number.isSafeInteger(nonce)||nonce!==0||typeof gasWalletBalanceWei!=="bigint"||gasWalletBalanceWei<BigInt(maxGasWei)+BigInt(target.feeWei))throw deny();
 const deadline=Number(m.deadline);
 if(!Number.isSafeInteger(deadline)||deadline<=now+60||deadline>now+300||m.payer!==target.payerAgent||m.worker!==target.workerAgent||m.reward!==target.rewardWei||m.evidenceDigest!==target.evidenceDigest)throw deny();
 const review=buildJobFeeReview({scope:{binding:b,legacy,workerAgent:target.workerAgent,epoch:m.epoch,evidenceDigest:target.evidenceDigest,deadline,nonce,maxGasWei,maxTotalWei,verifier:candidate.verifier},candidate,gasWalletBalanceWei,now});
 return {...review,status:"fee_authorization_preview_only",releaseMessage:feePilotReleaseMessage(review.terms)};
}
