import {Transaction,getAddress,keccak256} from "ethers";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {reviewProtocolFeeEnvelope} from "./protocol-fee-consent.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const deny=()=>Error("Fee execution envelope rejected");
const addr=x=>getAddress(x).toLowerCase();
// Pure offline boundary for a worker that already holds the common lock.
// No provider signer, RPC submission, raw signed bytes or retry authority.
// Observations must originate from a trusted canonical backend read.
export async function reviewJournaledFeeExecution({client,jobId,authorization,verifierSignature,deadline,unsigned,observation}={}){
 const identity=await readJournaledFeeIdentity({client,jobId});
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[jobId]);
 if(!identity||!r||!authorization||identity.binding.jobId!==jobId||identity.binding.agentId!==r.consent.payer||identity.binding.rewardWei!==String(r.reward_wei)||identity.binding.feeWei!==String(r.fee_wei)||identity.binding.policyDigest!==r.policy_digest||identity.binding.walletDigest!==r.wallet_digest||addr(identity.binding.gasWallet)!==addr(r.gas_wallet)||identity.reviewedAt>Number(r.reserved_at)||identity.expiresAt<=Number(r.reserved_at)||authorization.now<Number(r.reserved_at)||authorization.now>=Number(r.deadline)||deadline!==Number(r.deadline)||!observation||observation.policyDigest!==r.policy_digest||observation.walletDigest!==r.wallet_digest||observation.feeWalletReviewDigest!==identity.reviewDigest)throw deny();
 const env={VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash};
 const result=reviewProtocolFeeEnvelope({authorization:{binding:identity.binding,consent:r.consent,epoch:String(r.epoch),evidenceDigest:r.evidence_digest,feeTerms:r.fee_terms,env,signature:r.owner_signature,now:authorization.now},verifierSignature,deadline,unsigned,observation});
 const typed=routerTypedData({routerAddress:d.router,job:{id:jobId,payer_agent:r.consent.payer,worker_agent:r.consent.worker,reward_wei:String(r.reward_wei),result_digest:r.evidence_digest.slice(2)},epoch:String(r.epoch),deadline});
 if(typed.digest!==r.voucher_digest)throw deny();
 const tx=Transaction.from(unsigned);
 if(result.proofDigest!==r.proof_digest||result.maximumNetworkFeeWei!==String(tx.gasLimit*tx.maxFeePerGas))throw deny();
 const {rows:[attempt]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId]);
 const digest=keccak256(unsigned);
 if(attempt&&(attempt.envelope_digest!==digest||String(attempt.nonce)!==String(tx.nonce)||String(attempt.maximum_network_fee_wei)!==result.maximumNetworkFeeWei||String(attempt.transaction_value_wei)!==result.feeWei))throw deny();
 return {...result,status:attempt?"fee_attempt_already_journaled":"fee_envelope_candidate_reviewed",envelopeDigest:digest,nonce:tx.nonce,reviewDigest:identity.reviewDigest,executionReady:false,paymentAuthorized:false,broadcast:false,retryAllowed:false};
}
