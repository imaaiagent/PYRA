import {Transaction,Interface,getAddress,keccak256,verifyTypedData,id} from "ethers";
import {ROUTER_ABI,routerTypedData,inspectRouterReceipt} from "./router-settlement.mjs";
import {verifyPrivyProductionConsent} from "./standard-settlement-identity.mjs";
import {auditStandardMainnetFeeReceipt} from "./standard-mainnet-fee.mjs";
const addr=x=>getAddress(x).toLowerCase(),abi=new Interface(ROUTER_ABI);
const base={paymentAuthorized:false,broadcast:false,executionReady:false,accountingUpdated:false,retryAllowed:false,mainnetFeeBoundVerified:false};
const deny=()=>Error("Privy receipt review rejected");
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
// Read-only recovery boundary. Inputs must come from an immutable execution
// journal, not an API request. This module does not create such a journal,
// issue vouchers, sign, retry, release a reservation or update accounting.
export async function inspectPrivySettlementReceipt({provider,binding,journal,attempt,env={}}){
 if(env.STANDARD_PRIVY_RECEIPT_REVIEW_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true"))throw deny();
 const c=journal?.consent;
 if(!c||journal.job_id!==c.jobId||String(journal.payer_agent)!==c.payer||String(journal.expires_at)!==String(c.expiresAt)||
 journal.policy_digest!==binding?.policyDigest||journal.wallet_digest!==binding?.walletDigest||
 !hash(journal.reviewed_block_hash)||!Number.isSafeInteger(Number(journal.reviewed_block))||Number(journal.reviewed_block)<1||
 !Number.isSafeInteger(Number(journal.reviewed_at))||Number(journal.reviewed_at)<1||
 !hash(attempt?.txHash)||attempt.jobId!==c.jobId||attempt.proofDigest!==journal.proof_digest||
 !Number.isSafeInteger(attempt.preparedAt)||attempt.preparedAt<Number(journal.reviewed_at)||attempt.preparedAt>=c.expiresAt)throw deny();
 const proof=verifyPrivyProductionConsent({binding,consent:c,epoch:String(journal.epoch),evidenceDigest:journal.evidence_digest,signature:journal.signature,now:attempt.preparedAt});
 if(proof.digest!==journal.proof_digest||!Number.isSafeInteger(attempt.deadline)||attempt.deadline<=attempt.preparedAt||attempt.deadline>c.expiresAt)throw deny();
 const typed=routerTypedData({routerAddress:c.router,job:{id:c.jobId,payer_agent:c.payer,worker_agent:c.worker,reward_wei:c.rewardWei,result_digest:journal.evidence_digest.slice(2)},epoch:String(journal.epoch),deadline:attempt.deadline});
 if(attempt.voucherDigest!==typed.digest||!/^0x[0-9a-f]{130}$/i.test(attempt.verifierSignature||"")||addr(verifyTypedData(typed.domain,typed.types,typed.message,attempt.verifierSignature))!==addr(c.verifier))throw deny();
 if(typeof attempt.unsigned!=="string"||!/^0x02[0-9a-f]+$/.test(attempt.unsigned)||attempt.unsigned.length>4096)throw deny();
 const expected=Transaction.from(attempt.unsigned);
 if(expected.isSigned()||expected.unsignedSerialized!==attempt.unsigned||expected.chainId!==4663n||expected.type!==2||addr(expected.to)!==addr(c.router)||expected.value!==0n||expected.accessList?.length!==0||expected.data!==abi.encodeFunctionData("settle",[typed.message,attempt.verifierSignature])||
 expected.gasLimit<=0n||expected.maxFeePerGas<=0n||expected.maxPriorityFeePerGas<0n||expected.maxPriorityFeePerGas>expected.maxFeePerGas||expected.gasLimit*expected.maxFeePerGas>BigInt(c.maxGasWei))throw deny();
 if((await provider.getNetwork()).chainId!==4663n)throw deny();
 const reviewed=await provider.getBlock(Number(journal.reviewed_block));
 if(reviewed?.hash!==journal.reviewed_block_hash||reviewed.timestamp!==Number(journal.reviewed_at))throw deny();
 const [actual,receipt]=await Promise.all([provider.getTransaction(attempt.txHash),provider.getTransactionReceipt(attempt.txHash)]);
 if(!actual||!receipt)return {...base,status:"receipt_unresolved",paymentConfirmed:false,jobId:c.jobId,txHash:attempt.txHash};
 if(actual.hash!==attempt.txHash||receipt.hash!==attempt.txHash||actual.blockHash!==receipt.blockHash||actual.blockNumber!==receipt.blockNumber||
 !Number.isSafeInteger(receipt.blockNumber)||receipt.blockNumber<Number(journal.reviewed_block)||actual.type!==2||actual.chainId!==4663n||addr(actual.from)!==addr(c.gasWallet)||addr(receipt.from)!==addr(c.gasWallet)||addr(actual.to)!==addr(c.router)||addr(receipt.to)!==addr(c.router)||
 actual.data!==expected.data||actual.value!==0n||actual.nonce!==expected.nonce||actual.gasLimit!==expected.gasLimit||actual.maxFeePerGas!==expected.maxFeePerGas||actual.maxPriorityFeePerGas!==expected.maxPriorityFeePerGas||actual.accessList?.length!==0)throw deny();
 const block=await provider.getBlock(receipt.blockNumber),head=await provider.getBlock("latest");
 if(!block?.hash||block.hash!==receipt.blockHash||!Number.isSafeInteger(block.timestamp)||block.timestamp<attempt.preparedAt||!head?.hash||!Number.isSafeInteger(head.number)||head.number<receipt.blockNumber)throw deny();
 if(head.number-receipt.blockNumber+1<12)return {...base,status:"receipt_unconfirmed",paymentConfirmed:false,jobId:c.jobId,txHash:attempt.txHash};
 if(keccak256(await provider.getCode(c.router,receipt.blockNumber))!==c.routerCodeHash)throw deny();
 const fee=await auditStandardMainnetFeeReceipt({provider,txHash:attempt.txHash});
 if(fee.signedFeeCapWei!==String(expected.gasLimit*expected.maxFeePerGas)||BigInt(fee.actualFeeWei)>BigInt(c.maxGasWei))throw deny();
 let result;
 if(receipt.status===0){
  if(receipt.logs.length!==0)throw deny();
  result={status:"reverted_receipt_observed",paymentConfirmed:false};
 }else if(receipt.status===1){
  const checked=await inspectRouterReceipt({provider,routerAddress:c.router,vaultAddress:c.vault,typed,signature:attempt.verifierSignature,txHash:attempt.txHash});
  if(checked.status!=="confirmed"||checked.gasBountyWei!=="0"||checked.blockHash!==block.hash||checked.blockNumber!==receipt.blockNumber)throw deny();
  result={status:"settlement_receipt_observed",paymentConfirmed:true};
 }else throw deny();
 if((await provider.getBlock(receipt.blockNumber))?.hash!==block.hash||(await provider.getBlock(Number(journal.reviewed_block)))?.hash!==reviewed.hash||(await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
 return {...base,...result,jobId:c.jobId,txHash:attempt.txHash,actualFeeWei:fee.actualFeeWei,signedFeeCapWei:fee.signedFeeCapWei,blockNumber:receipt.blockNumber,blockHash:block.hash};
}
