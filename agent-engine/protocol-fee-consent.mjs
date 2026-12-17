import {getAddress,ZeroAddress,id,verifyMessage,verifyTypedData,Transaction,Interface} from "ethers";
import {privyJobConsentMessage} from "./standard-settlement-identity.mjs";
import {quoteConfiguredVerionProtocolFee} from "./protocol-fee-quote.mjs";
import {routerTypedData} from "./router-settlement.mjs";
const tuple="(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline)";
const abi=new Interface(["function settleWithFee("+tuple+",bytes) payable"]);
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const address=x=>{const a=getAddress(x);if(a===ZeroAddress)throw Error("Zero address");return a;};
const deny=()=>Error("Invalid fee-bearing consent or envelope");
const uint=x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(x)&&BigInt(x)<2n**256n;
function reviewedTerms({binding,consent,epoch,evidenceDigest,feeTerms,env}){
 if(!feeTerms||!hash(feeTerms.routeCodeHash)||feeTerms.routeCodeHash!==env?.VERION_PROTOCOL_FEE_ROUTE_CODE_HASH||address(feeTerms.routeAddress)!==address(env?.VERION_PROTOCOL_FEE_ROUTE_ADDRESS))throw deny();
 const route=address(feeTerms.routeAddress);
 if([consent.router,consent.vault,consent.gasWallet,consent.owner].map(address).includes(route))throw deny();
 const quote=quoteConfiguredVerionProtocolFee({rewardWei:consent.rewardWei,maxNetworkFeeWei:consent.maxGasWei,maxTotalWei:feeTerms.maxTotalWei},env);
 if(!quote.withinOwnerCap||BigInt(quote.platformFeeWei)<=0n||quote.platformFeeWei!==feeTerms.feeWei||address(feeTerms.treasuryAddress)!==quote.treasuryAddress||feeTerms.feeBps!==quote.feeBps)throw deny();
 const lines=privyJobConsentMessage({binding,consent,epoch,evidenceDigest}).split("\n");
 lines[0]="VERION Privy fee-bearing exact-job authorization v2";
 const legacyScope="One job only; no protocol fee, sponsorship, direct vault spending or other transfers.";
 if(lines.filter(x=>x===legacyScope).length!==1)throw deny();
 lines[lines.indexOf(legacyScope)]="One job only; exact additional protocol fee as specified below. No sponsorship, direct vault spending or other transfers.";
 lines.pop();
 return {quote,route,message:[...lines,"Paid route: "+route,"Paid route code hash: "+feeTerms.routeCodeHash,"Protocol treasury: "+quote.treasuryAddress,"Protocol fee basis points: "+quote.feeBps,"Additional protocol fee (wei): "+quote.platformFeeWei,"Maximum total cost (wei): "+quote.maximumTotalWei,"Owner total cap (wei): "+quote.ownerTotalCapWei,"The dedicated payer wallet supplies the exact protocol fee as transaction value plus network gas. Worker reward is paid from the vault without deduction. Authorize this job only; no other jobs, transfers or spending. Separate execution safeguards apply."].join("\n")};
}
export function protocolFeeConsentMessage(args){return reviewedTerms(args).message;}
export function verifyProtocolFeeConsent(args){
 const {binding,consent,signature,now}=args,r=reviewedTerms(args);
 if(!Number.isSafeInteger(now)||now<1||!Number.isSafeInteger(consent.expiresAt)||consent.expiresAt<=now||consent.expiresAt-now>604800||!/^0x[0-9a-f]{130}$/i.test(signature||"")||address(verifyMessage(r.message,signature))!==address(binding.owner))throw deny();
 return {proofDigest:id(r.message),feeWei:r.quote.platformFeeWei,maxTotalWei:r.quote.ownerTotalCapWei,paymentAuthorized:false,broadcast:false,executionReady:false};
}
// Offline candidate review, never a signer or release gate. Observations must
// come from trusted canonical reads. Existing zero-value consent is not valid
// on this distinct message domain. No raw transaction is returned.
export function reviewProtocolFeeEnvelope({authorization,verifierSignature,deadline,unsigned,observation}){
 const {binding,consent,epoch,evidenceDigest,feeTerms,now}=authorization;
 const proof=verifyProtocolFeeConsent(authorization),o=observation;
 if(!o||o.canonical!==true||o.evidenceRechecked!==true||o.noConflictingPayments!==true||o.providerSnapshotsMatch!==true||o.legacyGasDisabled!==true||o.recipientAllowed!==true||o.now!==now||o.chainId!==4663||o.routeCodeHash!==feeTerms.routeCodeHash||o.routerCodeHash!==consent.routerCodeHash||o.epoch!==epoch||!uint(o.gasWalletBalanceWei)||!uint(o.remainingRewardWei)||BigInt(o.remainingRewardWei)<BigInt(consent.rewardWei)||!Number.isSafeInteger(o.nonce)||o.nonce<0||o.pendingNonce!==o.nonce||!Number.isSafeInteger(deadline)||deadline<=now||deadline>consent.expiresAt||!Number.isSafeInteger(o.policyExpiresAt)||deadline>o.policyExpiresAt)throw deny();
 if(address(o.owner)!==address(binding.owner)||address(o.gasWallet)!==address(consent.gasWallet)||address(o.vaultOperator)!==address(consent.router)||address(o.verifier)!==address(consent.verifier)||address(o.routeRouter)!==address(consent.router)||address(o.routeTreasury)!==address(feeTerms.treasuryAddress)||o.routeFeeBps!==20)throw deny();
 const t=routerTypedData({routerAddress:consent.router,job:{id:consent.jobId,payer_agent:consent.payer,worker_agent:consent.worker,reward_wei:consent.rewardWei,result_digest:evidenceDigest.slice(2)},epoch,deadline});
 if(!/^0x[0-9a-f]{130}$/i.test(verifierSignature||"")||address(verifyTypedData(t.domain,t.types,t.message,verifierSignature))!==address(consent.verifier)||typeof unsigned!=="string"||!/^0x02[0-9a-f]+$/.test(unsigned)||unsigned.length>4096)throw deny();
 const tx=Transaction.from(unsigned);
 if(tx.isSigned()||tx.unsignedSerialized!==unsigned||tx.chainId!==4663n||tx.type!==2||address(tx.to)!==address(feeTerms.routeAddress)||tx.value!==BigInt(proof.feeWei)||tx.data!==abi.encodeFunctionData("settleWithFee",[t.message,verifierSignature])||tx.nonce!==o.nonce||tx.accessList?.length!==0||tx.gasLimit<=0n||tx.maxFeePerGas<=0n||tx.maxPriorityFeePerGas<0n||tx.maxPriorityFeePerGas>tx.maxFeePerGas)throw deny();
 const gas=tx.gasLimit*tx.maxFeePerGas;
 if(gas>BigInt(consent.maxGasWei)||gas+tx.value>BigInt(o.gasWalletBalanceWei)||BigInt(consent.rewardWei)+gas+tx.value>BigInt(proof.maxTotalWei))throw deny();
 return {...proof,status:"fee_envelope_reviewed",maximumNetworkFeeWei:String(gas),maximumWalletDebitWei:String(gas+tx.value),maximumTotalWei:String(BigInt(consent.rewardWei)+gas+tx.value),collectionEnabled:false};
}
