import {Transaction,Interface,keccak256,getAddress} from "ethers";
import {routerTypedData} from "./router-settlement.mjs";
import {verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {inspectProtocolFeeReceipt} from "./protocol-fee-receipt.mjs";
import {auditStandardMainnetFeeReceipt} from "./standard-mainnet-fee.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
const base={paymentAuthorized:false,broadcast:false,retryAllowed:false,accountingUpdated:false,collectionEnabled:false};
const addr=x=>getAddress(x).toLowerCase();
const deny=()=>Error("Fee journal receipt mismatch");
// Internal candidate only. The caller must load all records from immutable,
// reviewed storage. A public request must never supply a binding or journal.
// Reconstruct the exact historical authorization, not a fresh permission.
export async function reviewJournaledFeeReceipt({provider,binding,reservation:r,attempt:a,hashRecord:h,job}={}){
 try{
 if(!r||!a||!job||r.job_id!==job.id||a.job_id!==job.id||r.consent.jobId!==job.id||String(job.reward_wei)!==String(r.reward_wei)||String(job.payer_agent)!==r.consent.payer||String(job.worker_agent)!==r.consent.worker||job.result_digest!==r.evidence_digest.slice(2)||String(r.reward_wei)!==r.consent.rewardWei||String(r.max_gas_wei)!==r.consent.maxGasWei||String(r.max_total_wei)!==r.fee_terms.maxTotalWei||String(r.fee_wei)!==r.fee_terms.feeWei||r.policy_digest!==binding.policyDigest||r.wallet_digest!==binding.walletDigest||addr(r.gas_wallet)!==addr(binding.gasWallet)||addr(r.gas_wallet)!==addr(a.gas_wallet)||addr(r.consent.router)!==addr(d.router)||r.consent.routerCodeHash!==d.routerCodeHash||addr(r.consent.vault)!==addr(d.vault))throw deny();
 const env={VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash};
 const reservedAt=Number(r.reserved_at),preparedAt=Number(a.prepared_at),deadline=Number(r.deadline);
 if(![reservedAt,preparedAt,deadline].every(Number.isSafeInteger)||reservedAt<=0||preparedAt<reservedAt||preparedAt>=deadline||deadline-reservedAt>300||deadline>r.consent.expiresAt)throw deny();
 const proof=verifyProtocolFeeConsent({binding,consent:r.consent,epoch:String(r.epoch),evidenceDigest:r.evidence_digest,feeTerms:r.fee_terms,env,signature:r.owner_signature,now:reservedAt});
 if(proof.proofDigest!==r.proof_digest||proof.feeWei!==String(a.transaction_value_wei)||BigInt(a.maximum_network_fee_wei)>BigInt(r.max_gas_wei)||BigInt(r.reward_wei)+BigInt(a.transaction_value_wei)+BigInt(a.maximum_network_fee_wei)>BigInt(r.max_total_wei))throw deny();
 if(!h)return {...base,status:"hash_unresolved",jobId:job.id};
 if(h.job_id!==job.id||!/^0x[0-9a-f]{64}$/.test(h.tx_hash)||(await provider.getNetwork()).chainId!==4663n)throw deny();
 const tx=await provider.getTransaction(h.tx_hash);
 if(!tx)return {...base,status:"receipt_unresolved",jobId:job.id};
 if(tx.hash!==h.tx_hash||tx.chainId!==4663n||tx.type!==2||addr(tx.from)!==addr(a.gas_wallet)||addr(tx.to)!==addr(d.routeAddress)||String(tx.nonce)!==String(a.nonce)||String(tx.value)!==proof.feeWei||tx.accessList?.length!==0||tx.gasLimit<=0n||tx.maxFeePerGas<=0n||tx.maxPriorityFeePerGas<0n||tx.maxPriorityFeePerGas>tx.maxFeePerGas||tx.gasLimit*tx.maxFeePerGas!==BigInt(a.maximum_network_fee_wei))throw deny();
 const unsigned=Transaction.from({type:2,chainId:tx.chainId,to:tx.to,value:tx.value,nonce:tx.nonce,gasLimit:tx.gasLimit,maxFeePerGas:tx.maxFeePerGas,maxPriorityFeePerGas:tx.maxPriorityFeePerGas,data:tx.data,accessList:tx.accessList}).unsignedSerialized;
 if(keccak256(unsigned)!==a.envelope_digest)throw deny();
 const [voucher,signature]=abi.decodeFunctionData("settleWithFee",tx.data);
 const typed=routerTypedData({routerAddress:d.router,job,epoch:String(r.epoch),deadline});
 if(typed.digest!==r.voucher_digest||voucher.deadline!==BigInt(deadline)||tx.data!==abi.encodeFunctionData("settleWithFee",[typed.message,signature]))throw deny();
 const receipt=await provider.getTransactionReceipt(h.tx_hash);
 if(!receipt)return {...base,status:"receipt_unresolved",jobId:job.id};
 if(receipt.hash!==h.tx_hash||tx.blockNumber!==receipt.blockNumber||tx.blockHash!==receipt.blockHash||addr(receipt.from)!==addr(a.gas_wallet)||addr(receipt.to)!==addr(d.routeAddress)||!Number.isSafeInteger(receipt.blockNumber)||receipt.blockNumber<d.deploymentBlock||!/^0x[0-9a-f]{64}$/.test(receipt.blockHash||""))throw deny();
 const block=await provider.getBlock(receipt.blockNumber),head=await provider.getBlock("latest");
 if(block?.hash!==receipt.blockHash||!Number.isSafeInteger(block.timestamp)||block.timestamp<preparedAt||!head?.hash||!Number.isSafeInteger(head.number)||head.number<receipt.blockNumber)throw deny();
 if(head.number-receipt.blockNumber+1<12)return {...base,status:"receipt_unconfirmed",jobId:job.id};
 if(keccak256(await provider.getCode(d.routeAddress,receipt.blockNumber))!==d.routeCodeHash||keccak256(await provider.getCode(d.router,receipt.blockNumber))!==d.routerCodeHash)throw deny();
 const fee=await auditStandardMainnetFeeReceipt({provider,txHash:h.tx_hash});
 if(fee.block!==receipt.blockNumber||fee.signedFeeCapWei!==String(a.maximum_network_fee_wei)||BigInt(fee.actualFeeWei)>BigInt(r.max_gas_wei)||BigInt(fee.actualFeeWei)>BigInt(a.maximum_network_fee_wei))throw deny();
 if(receipt.status===0){
  if(!Array.isArray(receipt.logs)||receipt.logs.length!==0||(await provider.getBlock(receipt.blockNumber))?.hash!==block.hash||(await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
  return {...base,status:"fee_receipt_reverted",jobId:job.id,txHash:h.tx_hash,proofDigest:proof.proofDigest,blockNumber:receipt.blockNumber,blockHash:block.hash,actualNetworkFeeWei:fee.actualFeeWei,receiptVerified:true};
 }
 if(receipt.status!==1||block.timestamp>deadline)throw deny();
 const observed=await inspectProtocolFeeReceipt({provider,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,routerAddress:d.router,routerCodeHash:d.routerCodeHash,vaultAddress:d.vault,verifierAddress:r.consent.verifier,feePayerAddress:a.gas_wallet,job,epoch:String(r.epoch),deadline,signature,txHash:h.tx_hash});
 if(observed.status!=="protocol_fee_receipt_observed"||observed.blockNumber!==receipt.blockNumber||observed.blockHash!==block.hash||(await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
 return {...observed,...base,jobId:job.id,proofDigest:proof.proofDigest,actualNetworkFeeWei:fee.actualFeeWei};
 }catch{return {...base,status:"fee_journal_recovery_blocked"};}
}
