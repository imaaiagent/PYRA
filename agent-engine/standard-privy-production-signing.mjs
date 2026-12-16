import {selectBudgetedFee} from "./standard-mainnet-fee.mjs";
import {getAddress,Transaction,Interface,verifyTypedData,id,toQuantity,keccak256} from "ethers";
import {ROUTER_ABI,routerTypedData} from "./router-settlement.mjs";
import {reviewPrivyProductionCandidate,verifyPrivyProductionConsent,privyProductionConsentMessage} from "./standard-settlement-identity.mjs";
import {assessStandardAgentGas} from "./standard-agent-settlement.mjs";
const addr=x=>getAddress(x).toLowerCase(),abi=new Interface(ROUTER_ABI);
const deny=()=>Error("Privy production signing review rejected");
// Offline boundary only: all rows/observations must originate from locked
// storage and independent chain reads. The journal is evidence, not authority.
export function reviewRecordedPrivyConsent({binding,journal,candidate,observation}){
 const c=journal?.consent;
 if(!c||journal.job_id!==c.jobId||String(journal.payer_agent)!==c.payer||
 String(journal.expires_at)!==String(c.expiresAt)||journal.policy_digest!==binding?.policyDigest||
 journal.wallet_digest!==binding?.walletDigest||!Number.isSafeInteger(Number(journal.reviewed_block))||
 Number(journal.reviewed_block)<1||!/^0x[0-9a-f]{64}$/.test(journal.reviewed_block_hash||"")||
 !Number.isSafeInteger(Number(journal.reviewed_at))||Number(journal.reviewed_at)<1||
 Number(journal.reviewed_at)>observation?.now||Number(journal.reviewed_block)>observation?.block)throw deny();
 const args={binding,consent:c,epoch:String(journal.epoch),evidenceDigest:journal.evidence_digest,signature:journal.signature};
 const stored=verifyPrivyProductionConsent({...args,now:Number(journal.reviewed_at)});
 if(stored.digest!==journal.proof_digest||id(privyProductionConsentMessage(args))!==journal.proof_digest)throw deny();
 if(observation.journalBlockCanonical!==true||observation.journalBlockHash!==journal.reviewed_block_hash)throw deny();
 return reviewPrivyProductionCandidate({...args,candidate,observation});
}
// Read-only rehearsal of the exact transaction envelope. No provider call,
// signer callback, signing digest export, reservation or raw transaction output.
// Explicit test fee model only; a mainnet fee estimate is NOT a bound.
export function reviewPrivySigningEnvelope({binding,journal,candidate,observation,unsigned,verifierSignature,fee,env={}}){
 if(env.STANDARD_AGENT_LOCAL_TEST!=="true"||env.STANDARD_PRIVY_SIGNING_REHEARSAL_ENABLED!=="true"||
 env.SETTLEMENT_PAUSED!=="true"||["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","LOCAL_SETTLEMENT_PILOT_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED"].some(k=>env[k]==="true")||
 fee?.model!=="isolated_fixture"||observation?.isolatedFixture!==true||observation?.gasWalletCode!=="0x"||
 !Number.isSafeInteger(observation?.nonce)||observation.nonce<0||observation.pendingNonce!==observation.nonce)throw deny();
 const reviewed=reviewRecordedPrivyConsent({binding,journal,candidate,observation}),c=journal.consent,t=candidate.typed;
 if(!/^0x[0-9a-f]{130}$/i.test(verifierSignature||"")||addr(verifyTypedData(t.domain,t.types,t.message,verifierSignature))!==addr(c.verifier))throw deny();
 if(typeof unsigned!=="string"||!/^0x02[0-9a-f]+$/.test(unsigned)||unsigned.length>4096)throw deny();
 const tx=Transaction.from(unsigned);
 if(tx.isSigned()||tx.type!==2||tx.chainId!==4663n||addr(tx.to)!==addr(c.router)||tx.value!==0n||
 tx.nonce!==observation.nonce||tx.accessList?.length!==0||tx.unsignedSerialized!==unsigned||
 tx.data!==abi.encodeFunctionData("settle",[t.message,verifierSignature])||
 typeof tx.maxPriorityFeePerGas!=="bigint"||tx.maxPriorityFeePerGas<0n||tx.maxPriorityFeePerGas>tx.maxFeePerGas)throw deny();
 const gas=assessStandardAgentGas({gasLimit:tx.gasLimit,maxFeePerGas:tx.maxFeePerGas,additionalFeeUpperBoundWei:fee.additionalFeeUpperBoundWei,
 ownerGasCapWei:BigInt(c.maxGasWei),walletBalanceWei:BigInt(observation.gasWalletBalanceWei)});
 if(gas.status!=="gas_covered")throw deny();
 return {status:"isolated_signing_envelope_reviewed",jobId:c.jobId,proofDigest:reviewed.proofDigest,maximumGasWei:String(gas.maximumGasWei),
 paymentAuthorized:false,broadcast:false,executionReady:false,mainnetFeeBoundVerified:false};
}
// Verify a signed fixture independently, without ever returning usable raw bytes.
export function reviewPrivySignedFixture(args,raw){
 const reviewed=reviewPrivySigningEnvelope(args);
 if(typeof raw!=="string"||!/^0x02[0-9a-f]+$/.test(raw)||raw.length>4096)throw deny();
 const parsed=Transaction.from(raw);
 if(!parsed.isSigned()||parsed.type!==2||parsed.chainId!==4663n||parsed.unsignedSerialized!==args.unsigned||
 addr(parsed.from)!==addr(args.journal.consent.gasWallet)||parsed.serialized!==raw||!parsed.hash)throw deny();
 return {...reviewed,status:"isolated_signed_fixture_verified",signatureVerified:true};
}

// Local fixture only. Exercise the provider request/response boundary with an
// ephemeral signer supplied by tests. No network, runtime credentials or raw
// signature output. A reviewed production identity is not a live signer.
export async function rehearsePrivyProductionRequest({signing,fixtureSigner}){
 if(typeof fixtureSigner?.signTransaction!=="function"||typeof fixtureSigner?.getAddress!=="function"||
 signing?.env?.STANDARD_PRIVY_REQUEST_FIXTURE_ENABLED!=="true")throw deny();
 const args=structuredClone(signing);
 const reviewed=reviewPrivySigningEnvelope(args),tx=Transaction.from(args.unsigned);
 if(addr(await fixtureSigner.getAddress())!==addr(args.journal.consent.gasWallet))throw deny();
 const request={method:"eth_signTransaction",params:{transaction:{type:2,chain_id:4663,to:tx.to,data:tx.data,value:toQuantity(tx.value),nonce:toQuantity(tx.nonce),gas_limit:toQuantity(tx.gasLimit),max_fee_per_gas:toQuantity(tx.maxFeePerGas),max_priority_fee_per_gas:toQuantity(tx.maxPriorityFeePerGas)}}};
 const p=request.params.transaction;
 const raw=await fixtureSigner.signTransaction({type:p.type,chainId:p.chain_id,to:p.to,data:p.data,value:BigInt(p.value),nonce:Number(BigInt(p.nonce)),gasLimit:BigInt(p.gas_limit),maxFeePerGas:BigInt(p.max_fee_per_gas),maxPriorityFeePerGas:BigInt(p.max_priority_fee_per_gas),accessList:[]});
 const checked=reviewPrivySignedFixture(args,raw);
 return {...checked,status:"isolated_privy_request_roundtrip_verified",requestMethod:request.method,maximumGasWei:reviewed.maximumGasWei};
}

// Read-only quote for a previously reviewed exact voucher. Never obtains a
// verifier signature, wallet signature, reservation or execution permission.
// Both RPC estimates include Nitro parent gas at the observed block. Neither
// is a future fee guarantee; a suggested envelope is not a release bound.
const feeNode="0x00000000000000000000000000000000000000c8";
const feeAbi=new Interface(["function gasEstimateComponents(address to,bool contractCreation,bytes data) returns(uint64 gasEstimate,uint64 gasEstimateForL1,uint256 baseFee,uint256 l1BaseFeeEstimate)"]);
const feeQuantity=x=>{if(typeof x!=="string"||!/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(x)||x.length>66)throw deny();return BigInt(x);};
export async function quoteReviewedPrivySettlement({provider,binding,journal,candidate,observation,verifierSignature,env={}}){
 if(env.STANDARD_PRIVY_EXACT_FEE_QUOTE_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||
 env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||
 ["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","LOCAL_SETTLEMENT_PILOT_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED"].some(k=>env[k]==="true"))throw deny();
 const reviewed=reviewRecordedPrivyConsent({binding,journal,candidate,observation}),c=journal.consent,t=candidate.typed;
 if(!/^0x[0-9a-f]{130}$/i.test(verifierSignature||"")||addr(verifyTypedData(t.domain,t.types,t.message,verifierSignature))!==addr(c.verifier))throw deny();
 if((await provider.getNetwork()).chainId!==4663n)throw deny();
 // Quote at the original canonical observation, not a moving latest block.
 const head=await provider.getBlock(observation.block);
 const current=await provider.getBlock("latest");
 if(!current?.hash||!head?.hash||current.number<head.number||current.timestamp<head.timestamp||current.timestamp-head.timestamp>15||current.timestamp>=c.expiresAt||
 head.number!==observation.block||head.hash!==observation.blockHash||head.timestamp!==observation.now||head.timestamp>=c.expiresAt||
 keccak256(await provider.getCode(c.router,head.number))!==c.routerCodeHash||await provider.getCode(c.gasWallet,head.number)!=="0x")throw deny();
 const tag=toQuantity(head.number),data=abi.encodeFunctionData("settle",[t.message,verifierSignature]),from=addr(c.gasWallet);
 const tx={from,to:addr(c.router),value:"0x0",data};
 const [estimate,components,price,balance,nonce,pending]=await Promise.all([
 provider.send("eth_estimateGas",[tx,tag]),
 provider.send("eth_call",[{from,to:feeNode,data:feeAbi.encodeFunctionData("gasEstimateComponents",[tx.to,false,data])},tag]),
 provider.getFeeData(),provider.getBalance(from,head.number),provider.getTransactionCount(from,"latest"),provider.getTransactionCount(from,"pending")]);
 const estimated=feeQuantity(estimate),[total,parent,baseFee,parentBaseFee]=feeAbi.decodeFunctionResult("gasEstimateComponents",components);
 if(estimated<=0n||total<=0n||parent>total||baseFee<=0n||typeof price.maxFeePerGas!=="bigint"||price.maxFeePerGas<baseFee||
 typeof price.maxPriorityFeePerGas!=="bigint"||price.maxPriorityFeePerGas<0n||price.maxPriorityFeePerGas>price.maxFeePerGas||
 balance!==BigInt(observation.gasWalletBalanceWei)||!Number.isSafeInteger(nonce)||nonce<0||nonce!==pending||
 (await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
 const units=estimated>total?estimated:total,gasLimit=(units*120n+99n)/100n;
 const selected=env.STANDARD_PRIVY_ADAPTIVE_FEE_CAP_ENABLED==="true"?selectBudgetedFee({gasLimit,baseFee:typeof current.baseFeePerGas==="bigint"&&current.baseFeePerGas>baseFee?current.baseFeePerGas:baseFee,maxFeePerGas:price.maxFeePerGas,maxPriorityFeePerGas:price.maxPriorityFeePerGas,ownerCap:BigInt(c.maxGasWei)}):null;
 const chosenFee=selected?.selectedMaxFeePerGas??price.maxFeePerGas,cap=gasLimit*chosenFee;
 const latest=await provider.getBlock("latest");
 if(!latest?.hash||latest.number<head.number||latest.timestamp<head.timestamp||latest.timestamp-head.timestamp>15||latest.timestamp>=Number(t.message.deadline)||
 (await provider.getBlock(head.number))?.hash!==head.hash||await provider.getTransactionCount(from,"pending")!==nonce)throw deny();
 return {status:"exact_settlement_fee_quoted",jobId:c.jobId,proofDigest:reviewed.proofDigest,block:head.number,blockHash:head.hash,
 estimateGasUnits:String(estimated),componentGasUnits:String(total),parentGasUnits:String(parent),executionGasUnits:String(total-parent),
 baseFeeWei:String(baseFee),parentBaseFeeEstimateWei:String(parentBaseFee),estimatedFeeWei:String(units*baseFee),
 suggestedGasLimit:String(gasLimit),suggestedMaxFeePerGasWei:String(chosenFee),suggestedMaxPriorityFeePerGasWei:String(price.maxPriorityFeePerGas),nonce,suggestedFeeEnvelopeWei:String(cap),
 withinOwnerCap:cap<=BigInt(c.maxGasWei)&&(!selected||selected.covered),walletCoversSuggestedEnvelope:balance>=cap,
 paymentAuthorized:false,broadcast:false,executionReady:false,mainnetFeeBoundVerified:false};
}

// Production-shaped read-only envelope review. No signer access and no
// executable bytes are returned. Inputs are private trusted observations;
// a caller must load the actual immutable rows under the settlement lock.
// Estimates are not a release authorization or independent fee guarantee.
export async function reviewReservedPrivyMainnetEnvelope({provider,binding,journal,candidate,observation,verifierSignature,reservation,attempt,raw,env={}}){
 if(env.STANDARD_PRIVY_MAINNET_ENVELOPE_REVIEW_ENABLED!=="true"||env.STANDARD_AGENT_LOCAL_TEST==="true")throw deny();
 const c=journal?.consent,t=candidate?.typed;
 if(!c||!t||!reservation||reservation.job_id!==c.jobId||reservation.proof_digest!==journal.proof_digest||
 reservation.voucher_digest!==t.digest||String(reservation.deadline)!==String(t.message.deadline)||
 String(reservation.maximum_fee_wei)!==c.maxGasWei||Number(reservation.reserved_at)<Number(journal.reviewed_at)||
 Number(reservation.reserved_at)>observation?.now||Number(reservation.deadline)-observation?.now<30||
 String(observation?.legacyEscrowRetainedWei)!==env.STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI||
 !Number.isSafeInteger(observation?.nonce)||observation.nonce!==observation.pendingNonce)throw deny();
 if(raw!==undefined){
 // Preserve the exact signed envelope across fee changes. The caller has
 // already selected the reserved proof; no fresh quote may replace it.
 if(!attempt||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||
 env.STANDARD_PRIVY_EXACT_FEE_QUOTE_ENABLED!=="true"||
 ["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","LOCAL_SETTLEMENT_PILOT_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED"].some(k=>env[k]==="true"))throw deny();
 reviewRecordedPrivyConsent({binding,journal,candidate,observation});
 if(addr(verifyTypedData(t.domain,t.types,t.message,verifierSignature))!==addr(c.verifier))throw deny();
 const checked=reviewPinnedPrivySignedEnvelope({binding,journal,reservation,attempt,raw});
 if(checked.nonce!==observation.nonce||Number(attempt.prepared_at)>observation.now)throw deny();
 return {...checked,status:"mainnet_signed_envelope_reviewed"};
 }
 const quote=await quoteReviewedPrivySettlement({provider,binding,journal,candidate,observation,verifierSignature,env});
 if(!quote.withinOwnerCap||!quote.walletCoversSuggestedEnvelope||quote.nonce!==observation.nonce)throw deny();
 const tx=Transaction.from({type:2,chainId:4663,to:addr(c.router),value:0n,nonce:quote.nonce,
 gasLimit:BigInt(quote.suggestedGasLimit),maxFeePerGas:BigInt(quote.suggestedMaxFeePerGasWei),maxPriorityFeePerGas:BigInt(quote.suggestedMaxPriorityFeePerGasWei),
 data:abi.encodeFunctionData("settle",[t.message,verifierSignature]),accessList:[]});
 const envelopeDigest=tx.unsignedHash,maximumGasWei=quote.suggestedFeeEnvelopeWei;
 if(attempt&&(attempt.job_id!==c.jobId||attempt.proof_digest!==journal.proof_digest||addr(attempt.gas_wallet)!==addr(c.gasWallet)||
 String(attempt.nonce)!==String(tx.nonce)||attempt.envelope_digest!==envelopeDigest||String(attempt.maximum_fee_wei)!==maximumGasWei||
 Number(attempt.prepared_at)<Number(reservation.reserved_at)||Number(attempt.prepared_at)>observation.now||Number(attempt.prepared_at)>=Number(reservation.deadline)))throw deny();
 return {status:"mainnet_unsigned_envelope_reviewed",jobId:c.jobId,proofDigest:journal.proof_digest,voucherDigest:t.digest,envelopeDigest,nonce:tx.nonce,maximumGasWei,gasLimit:String(tx.gasLimit),maxFeePerGasWei:String(tx.maxFeePerGas),maxPriorityFeePerGasWei:String(tx.maxPriorityFeePerGas),signatureVerified:false,paymentAuthorized:false,broadcast:false,executionReady:false,mainnetFeeBoundVerified:false};
}

// Verify a response against the original immutable attempt, not a new
// price quote. This is offline reconciliation only: a valid signature
// is NOT permission to submit, and an expired voucher stays unusable.
function reviewPinnedPrivyEnvelope({binding,journal,reservation,attempt,serialized,signed}){
 const c=journal?.consent;
 if(!c||!reservation||!attempt||typeof serialized!=="string"||!/^0x02[0-9a-f]+$/.test(serialized)||serialized.length>4096||
 journal.job_id!==c.jobId||reservation.job_id!==c.jobId||attempt.job_id!==c.jobId||
 reservation.proof_digest!==journal.proof_digest||attempt.proof_digest!==journal.proof_digest||
 String(journal.payer_agent)!==c.payer||journal.policy_digest!==binding?.policyDigest||journal.wallet_digest!==binding?.walletDigest||
 String(journal.expires_at)!==String(c.expiresAt)||String(reservation.maximum_fee_wei)!==c.maxGasWei||
 !Number.isSafeInteger(Number(journal.reviewed_at))||!Number.isSafeInteger(Number(reservation.reserved_at))||
 !Number.isSafeInteger(Number(attempt.prepared_at))||!Number.isSafeInteger(Number(reservation.deadline))||
 Number(reservation.reserved_at)<Number(journal.reviewed_at)||Number(attempt.prepared_at)<Number(reservation.reserved_at)||
 Number(attempt.prepared_at)>=Number(reservation.deadline)||Number(reservation.deadline)>c.expiresAt||
 Number(reservation.deadline)-Number(reservation.reserved_at)>300)throw deny();
 const proof=verifyPrivyProductionConsent({binding,consent:c,epoch:String(journal.epoch),evidenceDigest:journal.evidence_digest,signature:journal.signature,now:Number(journal.reviewed_at)});
 if(proof.digest!==journal.proof_digest)throw deny();
 const tx=Transaction.from(serialized);
 if(tx.isSigned()!==signed||tx.type!==2||tx.chainId!==4663n||
 (signed?(tx.serialized!==serialized||!tx.hash||addr(tx.from)!==addr(c.gasWallet)):tx.unsignedSerialized!==serialized)||tx.value!==0n||
 addr(attempt.gas_wallet)!==addr(c.gasWallet)||addr(tx.to)!==addr(c.router)||
 tx.accessList?.length!==0||String(tx.nonce)!==String(attempt.nonce)||tx.unsignedHash!==attempt.envelope_digest||
 tx.gasLimit<=0n||tx.maxFeePerGas<=0n||tx.maxPriorityFeePerGas<0n||tx.maxPriorityFeePerGas>tx.maxFeePerGas||
 String(tx.gasLimit*tx.maxFeePerGas)!==String(attempt.maximum_fee_wei)||tx.gasLimit*tx.maxFeePerGas>BigInt(c.maxGasWei))throw deny();
 const [voucher,signature]=abi.decodeFunctionData("settle",tx.data);
 const expected=routerTypedData({routerAddress:c.router,job:{id:c.jobId,payer_agent:c.payer,worker_agent:c.worker,reward_wei:c.rewardWei,result_digest:journal.evidence_digest.slice(2)},epoch:String(journal.epoch),deadline:Number(reservation.deadline)});
 if(String(voucher.deadline)!==String(reservation.deadline)||expected.digest!==reservation.voucher_digest||
 addr(verifyTypedData(expected.domain,expected.types,expected.message,signature))!==addr(c.verifier)||
 tx.data!==abi.encodeFunctionData("settle",[expected.message,signature]))throw deny();
 return {tx,proofDigest:proof.digest,voucherDigest:expected.digest};
}
export function reviewPinnedPrivySignedEnvelope({binding,journal,reservation,attempt,raw}){
 const {tx,proofDigest,voucherDigest}=reviewPinnedPrivyEnvelope({binding,journal,reservation,attempt,serialized:raw,signed:true});
 return {status:"pinned_signature_verified",jobId:journal.job_id,proofDigest,voucherDigest,
 envelopeDigest:tx.unsignedHash,txHash:tx.hash,nonce:tx.nonce,maximumGasWei:String(attempt.maximum_fee_wei),signatureVerified:true,
 paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false,mainnetFeeBoundVerified:false};
}
// Prepare only the exact pinned request, never call a signer. The request
// is internal and must not be logged or served to a browser. Validity here
// is not live authorization: current policy, chain, deadline and release
// controls must independently be checked by a future execution worker.
export function preparePinnedPrivyRequest({binding,journal,reservation,attempt,unsigned,env={}}){
 if(env.STANDARD_PRIVY_PINNED_REQUEST_REVIEW_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||
 env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST!==journal?.proof_digest||
 env.STANDARD_PRIVY_TEST_JOB_ID!==journal?.job_id||env.STANDARD_PRIVY_TEST_AGENT_ID!==String(journal?.payer_agent)||
 binding?.provider!=="privy"||binding.state!=="identity_reviewed"||binding.walletId!==env.STANDARD_PRIVY_TEST_WALLET_ID||
 binding.appId!==env.STANDARD_PRIVY_APP_ID||binding.policyId!==env.STANDARD_PRIVY_TEST_POLICY_ID||
 ["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","LOCAL_SETTLEMENT_PILOT_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED"].some(k=>env[k]==="true"))throw deny();
 const {tx,proofDigest,voucherDigest}=reviewPinnedPrivyEnvelope({binding,journal,reservation,attempt,serialized:unsigned,signed:false});
 return {status:"pinned_request_prepared",walletId:binding.walletId,proofDigest,voucherDigest,envelopeDigest:tx.unsignedHash,
 body:{method:"eth_signTransaction",params:{transaction:{type:2,chain_id:4663,to:tx.to,data:tx.data,value:toQuantity(tx.value),nonce:toQuantity(tx.nonce),gas_limit:toQuantity(tx.gasLimit),max_fee_per_gas:toQuantity(tx.maxFeePerGas),max_priority_fee_per_gas:toQuantity(tx.maxPriorityFeePerGas)}}},
 paymentAuthorized:false,broadcast:false,executionReady:false,mainnetFeeBoundVerified:false,retryAllowed:false};
}
