import {Interface,Transaction,getAddress,verifyTypedData,keccak256,toQuantity} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {selectBudgetedFee} from "./standard-mainnet-fee.mjs";
import {verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {routerTypedData} from "./router-settlement.mjs";
const route=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
const node=new Interface(["function gasEstimateComponents(address to,bool contractCreation,bytes data) returns(uint64 gasEstimate,uint64 gasEstimateForL1,uint256 baseFee,uint256 l1BaseFeeEstimate)"]);
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,mainnetFeeBoundVerified:false};
const deny=()=>Error("Exact fee quote blocked");
const failureStages=new Set(["wallet_snapshot","route_simulation","node_components","base_fee_comparison","native_estimate","final_freshness","fee_budget"]);
const stageError=(stage)=>Object.assign(deny(),{quoteStage:stage});
const addr=x=>getAddress(x).toLowerCase();
const flags=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED"];
// Reviewed candidate for a bounded mismatch between Nitro NodeInterface
// and the canonical block base fee. Default is exact equality. Opt-in
// tolerates at most 1% relative to the smaller positive sample, and uses
// the larger sample for budgeting; this is a chosen conservative release
// limit, not a protocol guarantee. No cap increase or gas-limit reduction.
export function selectConservativeQuoteBaseFee({blockBaseFee,nodeBaseFee,allowBoundedDrift=false}){
 if(typeof blockBaseFee!=="bigint"||typeof nodeBaseFee!=="bigint"||blockBaseFee<=0n||nodeBaseFee<=0n)throw deny();
 if(blockBaseFee===nodeBaseFee)return blockBaseFee;
 const low=blockBaseFee<nodeBaseFee?blockBaseFee:nodeBaseFee,high=blockBaseFee>nodeBaseFee?blockBaseFee:nodeBaseFee;
 if(allowBoundedDrift!==true||(high-low)*100n>low)throw deny();
 return high;
}
// Deterministic budget calculation. Parent gas is already included in total;
// never subtract it or reduce the gas limit to make a budget fit.
export function planExactFeeEnvelope({gasEstimate,parentGas,baseFee,feeData,maxGasWei,balanceWei,feeWei}){
 if([gasEstimate,parentGas,baseFee,maxGasWei,balanceWei,feeWei].some(x=>typeof x!=="bigint")||gasEstimate<21000n||parentGas<0n||parentGas>gasEstimate||feeWei<=0n||balanceWei<0n)throw deny();
 const gasLimit=(gasEstimate*120n+99n)/100n;
 const p=selectBudgetedFee({gasLimit,baseFee,maxFeePerGas:feeData.maxFeePerGas,maxPriorityFeePerGas:feeData.maxPriorityFeePerGas,ownerCap:maxGasWei});
 const walletDebit=p.maximumFeeWei+feeWei;
 return {covered:p.covered&&balanceWei>=walletDebit,gasBudgetCovered:p.covered,walletBalanceCovered:balanceWei>=walletDebit,gasLimit,maxFeePerGas:p.selectedMaxFeePerGas,maxPriorityFeePerGas:feeData.maxPriorityFeePerGas,maximumNetworkFeeWei:p.maximumFeeWei,maximumWalletDebitWei:walletDebit};
}
// Backend candidate only. Caller provides a canonical router candidate and
// separately authorized existing owner proof and verifier voucher. No key
// loading, issuance, signing, database mutation or RPC submission.
export async function observeExactFeeQuote({provider,candidate,authorization,verifierSignature,env={}}={}){
 let stage="gate";
 try{
 if(env.VERION_PROTOCOL_FEE_EXACT_QUOTE_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true"))return {...closed,status:"disabled"};
 stage="authorization";
 const {binding:b,consent:c,epoch,evidenceDigest,feeTerms}=authorization;
 if(c.jobId!==env.VERION_PROTOCOL_FEE_TEST_JOB_ID||b.jobId!==c.jobId||addr(b.gasWallet)!==addr(c.gasWallet)||addr(b.gasWallet)!==addr(env.VERION_PROTOCOL_FEE_WALLET_ADDRESS)||addr(feeTerms.routeAddress)!==addr(d.routeAddress)||feeTerms.routeCodeHash!==d.routeCodeHash||addr(c.router)!==addr(d.router)||c.routerCodeHash!==d.routerCodeHash||addr(c.vault)!==addr(d.vault)||addr(feeTerms.treasuryAddress)!==addr(d.treasury)||(await provider.getNetwork()).chainId!==4663n)throw deny();
 const head=await provider.getBlock(candidate.head.number),tip=await provider.getBlock("latest"),deadline=Number(candidate.typed.message.deadline);
 if(!head?.hash||!Number.isSafeInteger(head.timestamp)||!Number.isSafeInteger(head.number)||head.timestamp!==authorization.now||head.hash!==candidate.head.hash||head.number!==candidate.head.number||!tip?.hash||!Number.isSafeInteger(tip.timestamp)||tip.number<head.number||tip.timestamp<head.timestamp||tip.timestamp-head.timestamp>15||!Number.isSafeInteger(deadline)||deadline<=tip.timestamp||deadline>c.expiresAt)throw deny();
 const proof=verifyProtocolFeeConsent({...authorization,env:{VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash}});
 const t=routerTypedData({routerAddress:d.router,job:{id:c.jobId,payer_agent:c.payer,worker_agent:c.worker,reward_wei:c.rewardWei,result_digest:evidenceDigest.slice(2)},epoch,deadline});
 if(t.digest!==candidate.typed.digest||addr(candidate.owner)!==addr(b.owner)||addr(candidate.verifier)!==addr(c.verifier)||addr(verifyTypedData(t.domain,t.types,t.message,verifierSignature))!==addr(c.verifier))throw deny();
 stage="chain";
 if(keccak256(await provider.getCode(d.routeAddress,head.number))!==d.routeCodeHash||keccak256(await provider.getCode(d.router,head.number))!==d.routerCodeHash||await provider.getCode(b.gasWallet,head.number)!=="0x")throw deny();
 stage="simulation_and_freshness";
 return await quoteVerifiedFeeCall({provider,head,b,c,t,proof,verifierSignature,deadline,allowNativeEstimate:env.VERION_PROTOCOL_FEE_NATIVE_ESTIMATE_ENABLED==="true",allowBoundedDrift:env.VERION_PROTOCOL_FEE_BASE_FEE_DRIFT_ENABLED==="true"});
 }catch(error){return {...closed,status:"exact_fee_quote_blocked",stage,detailStage:failureStages.has(error?.quoteStage)?error.quoteStage:null};}
}

// Internal read-only RPC boundary. Only the authorization- and code-checked
// wrapper above is an entrypoint for operator diagnostics. Exported for mock
// RPC tests; inputs are not accepted from a public API. No execution authority.
export async function quoteVerifiedFeeCall({provider,head,b,c,t,proof,verifierSignature,deadline,allowNativeEstimate=false,allowBoundedDrift=false}){
 let phase="wallet_snapshot";
 try{
 const [nonce,pendingNonce,balance,feeData]=await Promise.all([provider.getTransactionCount(b.gasWallet,"latest"),provider.getTransactionCount(b.gasWallet,"pending"),provider.getBalance(b.gasWallet,head.number),provider.getFeeData()]);
 if(!Number.isSafeInteger(nonce)||nonce<0||nonce!==pendingNonce||typeof head.baseFeePerGas!=="bigint"||head.baseFeePerGas<=0n)throw deny();
 const data=route.encodeFunctionData("settleWithFee",[t.message,verifierSignature]),value=BigInt(proof.feeWei);

 const tag=toQuantity(head.number),call={from:b.gasWallet,to:d.routeAddress,data,value:toQuantity(value)};
 phase="route_simulation";const raw=await provider.send("eth_call",[call,tag]);if(raw!=="0x")throw deny();
 // Arbitrum native estimate includes both L2 execution and L1 posting.
 // NodeInterface is a supplementary breakdown. Default still requires
 // both; alternative release must be explicitly enabled and independently
 // reviewed. A decoded contradiction is never treated as unavailability.
 phase="node_components";let components=null,estimateRaw,budgetBaseFee=head.baseFeePerGas;
 try{estimateRaw=await provider.send("eth_call",[{from:b.gasWallet,to:"0x00000000000000000000000000000000000000c8",value:toQuantity(value),data:node.encodeFunctionData("gasEstimateComponents",[d.routeAddress,false,data])},tag]);}
 catch{if(!allowNativeEstimate)throw deny();}
 if(estimateRaw!==undefined&&estimateRaw!=="0x"){
  const [total,parent,base]=node.decodeFunctionResult("gasEstimateComponents",estimateRaw);
  if(total<21000n||parent>total)throw deny();
  phase="base_fee_comparison";budgetBaseFee=selectConservativeQuoteBaseFee({blockBaseFee:head.baseFeePerGas,nodeBaseFee:base,allowBoundedDrift});
  components={total,parent,base};
 }else if(!allowNativeEstimate)throw deny();
 phase="native_estimate";const estimateText=await provider.send("eth_estimateGas",[call,tag]);
 if(typeof estimateText!=="string"||!/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(estimateText)||estimateText.length>66)throw deny();
 const rpcEstimate=BigInt(estimateText);
 if(rpcEstimate<21000n)throw deny();
 // Unknown parent breakdown is not a zero parent charge: native total
 // already includes it. Do not subtract parent gas from either estimate.
 const estimate=components&&components.total>rpcEstimate?components.total:rpcEstimate;

 const estimationMethod=components?(components.base===head.baseFeePerGas?"native_and_node_components":"native_and_node_conservative_base_fee"):"native_total_only";

 phase="final_freshness";const tip=await provider.getBlock("latest");
 if(!tip?.hash||tip.number<head.number||tip.timestamp<head.timestamp||tip.timestamp-head.timestamp>15||tip.timestamp>=deadline||typeof tip.baseFeePerGas!=="bigint"||tip.baseFeePerGas<=0n||(await provider.getBlock(head.number))?.hash!==head.hash||await provider.getTransactionCount(b.gasWallet,"latest")!==nonce||await provider.getTransactionCount(b.gasWallet,"pending")!==nonce||await provider.getBalance(b.gasWallet,"latest")!==balance||await provider.getBalance(b.gasWallet,"pending")!==balance||(await provider.getNetwork()).chainId!==4663n)throw deny();
 // A fresh higher base fee is not itself stale state. Budget against the
 // highest verified sample, with the same 25% fee headroom and owner cap.
 phase="fee_budget";if(tip.baseFeePerGas>budgetBaseFee)budgetBaseFee=tip.baseFeePerGas;
 const plan=planExactFeeEnvelope({gasEstimate:estimate,parentGas:components?.parent??0n,baseFee:budgetBaseFee,feeData,maxGasWei:BigInt(c.maxGasWei),balanceWei:balance,feeWei:value});
 if(!plan.covered||BigInt(c.rewardWei)+plan.maximumWalletDebitWei>BigInt(proof.maxTotalWei))return {...closed,status:"exact_fee_budget_blocked",gasBudgetCovered:plan.gasBudgetCovered,walletBalanceCovered:plan.walletBalanceCovered};
 const unsigned=Transaction.from({type:2,chainId:4663,to:d.routeAddress,data,value,nonce,gasLimit:plan.gasLimit,maxFeePerGas:plan.maxFeePerGas,maxPriorityFeePerGas:plan.maxPriorityFeePerGas,accessList:[]}).unsignedSerialized;
 return {...closed,status:"exact_fee_quote_observed",jobId:c.jobId,block:head.number,blockHash:head.hash,voucherDigest:t.digest,proofDigest:proof.proofDigest,envelopeDigest:keccak256(unsigned),gasLimit:String(plan.gasLimit),maxFeePerGas:String(plan.maxFeePerGas),maxPriorityFeePerGas:String(plan.maxPriorityFeePerGas),maximumNetworkFeeWei:String(plan.maximumNetworkFeeWei),maximumWalletDebitWei:String(plan.maximumWalletDebitWei),feeWei:proof.feeWei,nonce,quoteIsPointInTime:true,estimationMethod,parentGasBreakdownAvailable:components!==null,budgetBaseFeeWei:String(budgetBaseFee),blockBaseFeeWei:String(head.baseFeePerGas),nodeBaseFeeWei:components?String(components.base):null,tipBaseFeeWei:String(tip.baseFeePerGas)};
 }catch{throw stageError(phase);}
}
