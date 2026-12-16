import {getAddress,Transaction,Interface,verifyTypedData,id,toQuantity} from "ethers";
import {ROUTER_ABI} from "./router-settlement.mjs";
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
