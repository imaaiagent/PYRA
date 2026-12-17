import {Interface,Transaction,keccak256,getAddress} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {reviewJournaledFeeExecution} from "./protocol-fee-execution-review.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
const route=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
const deny=()=>Error("Exact quote journal binding rejected");
const addr=x=>getAddress(x).toLowerCase();
const uint=x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(x);
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false,collectionEnabled:false,mainnetFeeBoundVerified:false};
// Internal, read-only composition boundary. The quote and observation must
// be obtained by trusted backend reads, never from a browser or public API.
// The reconstructed unsigned envelope remains local to this function.
export async function reviewQuotedFeeJournal({client,jobId,quote,observation,verifierSignature}={}){
 if(quote?.status!=="exact_fee_quote_observed"||quote.jobId!==jobId||quote.paymentAuthorized!==false||quote.broadcast!==false||quote.executionReady!==false||quote.quoteIsPointInTime!==true||!hash(quote.envelopeDigest)||!hash(quote.blockHash)||!Number.isSafeInteger(quote.block)||!Number.isSafeInteger(quote.nonce)||quote.nonce<0||!observation||observation.block!==quote.block||observation.blockHash!==quote.blockHash||observation.nonce!==quote.nonce)throw deny();
 const identity=await readJournaledFeeIdentity({client,jobId});
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[jobId]);
 if(!identity||!r||quote.proofDigest!==r.proof_digest||quote.voucherDigest!==r.voucher_digest||quote.feeWei!==String(r.fee_wei)||addr(identity.binding.gasWallet)!==addr(r.gas_wallet)||![quote.gasLimit,quote.maxFeePerGas,quote.maxPriorityFeePerGas,quote.maximumNetworkFeeWei,quote.maximumWalletDebitWei].every(uint))throw deny();
 const deadline=Number(r.deadline),t=routerTypedData({routerAddress:d.router,job:{id:jobId,payer_agent:r.consent.payer,worker_agent:r.consent.worker,reward_wei:String(r.reward_wei),result_digest:r.evidence_digest.slice(2)},epoch:String(r.epoch),deadline});
 if(t.digest!==quote.voucherDigest)throw deny();
 const tx=Transaction.from({type:2,chainId:4663,to:d.routeAddress,data:route.encodeFunctionData("settleWithFee",[t.message,verifierSignature]),value:BigInt(quote.feeWei),nonce:quote.nonce,gasLimit:BigInt(quote.gasLimit),maxFeePerGas:BigInt(quote.maxFeePerGas),maxPriorityFeePerGas:BigInt(quote.maxPriorityFeePerGas),accessList:[]});
 if(tx.gasLimit<21000n||String(tx.gasLimit*tx.maxFeePerGas)!==quote.maximumNetworkFeeWei||String(tx.gasLimit*tx.maxFeePerGas+tx.value)!==quote.maximumWalletDebitWei||keccak256(tx.unsignedSerialized)!==quote.envelopeDigest)throw deny();
 const reviewed=await reviewJournaledFeeExecution({client,jobId,authorization:{now:observation.now},verifierSignature,deadline,unsigned:tx.unsignedSerialized,observation});
 if(reviewed.envelopeDigest!==quote.envelopeDigest||reviewed.maximumNetworkFeeWei!==quote.maximumNetworkFeeWei||reviewed.feeWei!==quote.feeWei)throw deny();
 return {...closed,status:"exact_quote_journal_reviewed",jobId,block:quote.block,envelopeDigest:reviewed.envelopeDigest,maximumNetworkFeeWei:reviewed.maximumNetworkFeeWei,maximumWalletDebitWei:quote.maximumWalletDebitWei,feeWei:reviewed.feeWei,attemptAlreadyJournaled:reviewed.status==="fee_attempt_already_journaled"};
}
