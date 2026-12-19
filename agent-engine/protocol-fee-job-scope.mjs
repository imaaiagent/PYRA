// Read-only shared scope loader. Caller supplies an authenticated owner,
// reviewed caps, and a read-only transaction; callers must separately check
// all reservation conflicts and the route release. No authorization grant.
import {getAddress} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {prepareRouterCandidate} from "./router-settlement.mjs";
import {observeFeeRewardBudget} from "./protocol-fee-reward-budget.mjs";
import {buildJobFeeReview} from "./protocol-fee-job-authorization.mjs";
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Job fee scope unavailable");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const positive=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false};
export function bindJournaledJobReview({job,identity,candidate,sessionOwner,nonce,pendingNonce,maxGasWei,maxTotalWei,gasWalletBalanceWei}={}){
 const b=identity?.binding,m=candidate?.typed?.message,now=candidate?.head?.timestamp;
 if(!job||!b||!m||!uuid.test(job.id)||job.status!=="pending"||job.approval_signature!==null||job.result_digest!==job.evidence_result_digest||job.evidence_state!=="evidence_verified"||job.evidence_payment_authorized!==false||job.result_payment_authorized!==false||job.id!==b.jobId||job.id!==candidate.jobId||job.payer_agent!==b.agentId||job.reward_wei!==b.rewardWei||addr(sessionOwner)!==addr(b.owner)||addr(candidate.owner)!==addr(sessionOwner)||m.payer!==job.payer_agent||m.worker!==job.worker_agent||m.reward!==job.reward_wei||m.evidenceDigest!=="0x"+job.result_digest||nonce!==pendingNonce||!Number.isSafeInteger(nonce)||nonce<0||!positive(maxGasWei)||!positive(maxTotalWei))throw deny();
 const scope={binding:b,legacy:identity.legacy,workerAgent:job.worker_agent,epoch:m.epoch,evidenceDigest:m.evidenceDigest,deadline:Number(m.deadline),nonce,maxGasWei,maxTotalWei,verifier:candidate.verifier};
 const review=buildJobFeeReview({scope,candidate,gasWalletBalanceWei,now});
 return {...closed,scope,review};
}
export async function readCanonicalJobFeeScope({client,provider,jobId,sessionOwner,deadline,maxGasWei,maxTotalWei}={}){
 if(!uuid.test(jobId||"")||!positive(maxGasWei)||!positive(maxTotalWei)||!Number.isSafeInteger(deadline)||(await provider.getNetwork()).chainId!==4663n)throw deny();
 const {rows}=await client.query("SELECT j.id,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.status,j.approval_signature,j.result->>'digest' AS result_digest,n.result_digest AS evidence_result_digest,n.evidence->>'state' AS evidence_state,n.evidence->'paymentAuthorized' AS evidence_payment_authorized,j.result->'paymentAuthorized' AS result_payment_authorized FROM nevo_robinhood.jobs j JOIN nevo_robinhood.native_job_evidence n ON n.job_id=j.id WHERE j.id=$1",[jobId]);
 if(rows.length!==1||rows[0].id!==jobId)throw deny();
 const identity=await readJournaledFeeIdentity({client,jobId});
 if(!identity||addr(identity.binding.owner)!==addr(sessionOwner))throw deny();
 const candidate=await prepareRouterCandidate({pool:client,provider,routerAddress:d.router,routerCodeHash:d.routerCodeHash,vaultAddress:d.vault,jobId,sessionOwner,deadline});
 const budget=await observeFeeRewardBudget({provider,candidate});
 if(budget.status!=="reward_budget_observed")return {...closed,status:"job_fee_scope_budget_blocked"};
 const wallet=identity.binding.gasWallet;
 const [nonce,pendingNonce,gasWalletBalanceWei]=await Promise.all([provider.getTransactionCount(wallet,candidate.head.number),provider.getTransactionCount(wallet,"pending"),provider.getBalance(wallet,candidate.head.number)]);
 const bound=bindJournaledJobReview({job:rows[0],identity,candidate,sessionOwner,nonce,pendingNonce,maxGasWei,maxTotalWei,gasWalletBalanceWei});
 const tip=await provider.getBlock("latest");
 if(!tip?.hash||tip.timestamp<candidate.head.timestamp||tip.timestamp-candidate.head.timestamp>15||tip.timestamp>=deadline||(await provider.getBlock(candidate.head.number))?.hash!==candidate.head.hash||await provider.getTransactionCount(wallet,"latest")!==nonce||await provider.getTransactionCount(wallet,"pending")!==nonce||await provider.getBalance(wallet,"pending")!==gasWalletBalanceWei||(await provider.getNetwork()).chainId!==4663n)throw deny();
 // Private return; do not serialize identity, scope or messages into logs/API.
 return {...bound,status:"job_fee_scope_reviewed_only",candidate,identity,gasWalletBalanceWei};
}
