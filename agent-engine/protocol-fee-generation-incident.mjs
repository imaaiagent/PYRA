// Post-incident diagnostic only. No owner request, journal mutation, voucher
// issuance, transaction signing, broadcast, replacement or retry.
import {readFileSync} from "node:fs";
import {Contract,Interface,getAddress,id,toQuantity} from "ethers";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {ROUTER_ABI,routerTypedData} from "./router-settlement.mjs";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {decryptFeeVoucher} from "./protocol-fee-verifier-handoff.mjs";
import {generationWorkerGate,assertGenerationSchemaReady} from "./protocol-fee-generation-live-scope.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const route=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
const node=new Interface(["function gasEstimateComponents(address to,bool contractCreation,bytes data) returns(uint64 gasEstimate,uint64 gasEstimateForL1,uint256 baseFee,uint256 l1BaseFeeEstimate)"]);
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,accountingUpdated:false};
const deny=()=>Error("Incident observation blocked");
const tables={legacyReservation:"protocol_fee_reservations",legacyAttempt:"protocol_fee_attempts",legacyHash:"protocol_fee_hashes",legacyOutcome:"protocol_fee_outcomes",proposal:"protocol_fee_successor_proposals",cutover:"protocol_fee_generation_cutovers",authorization:"protocol_fee_generation_authorizations",voucher:"protocol_fee_generation_vouchers",attempt:"protocol_fee_generation_attempts",hash:"protocol_fee_generation_hashes",outcome:"protocol_fee_generation_outcomes",confirmedPayment:"confirmed_job_payments"};
export function classifyGenerationIncident({counts,settled,confirmedSettled,nonce,pendingNonce,confirmedNonce,confirmedTimestamp,deadline}={}){
 if(!counts||!Object.keys(tables).every(k=>Number.isSafeInteger(counts[k])&&counts[k]>=0&&counts[k]<=1)||![settled,confirmedSettled].every(x=>typeof x==="boolean")||![nonce,pendingNonce,confirmedNonce,confirmedTimestamp,deadline].every(Number.isSafeInteger))return "observation_incomplete";
 if(settled||confirmedSettled||counts.hash||counts.legacyHash||counts.outcome||counts.legacyOutcome||counts.confirmedPayment)return "receipt_reconciliation_required";
 if(counts.attempt||counts.legacyAttempt||nonce!==0||pendingNonce!==0||confirmedNonce!==0)return "attempt_reconciliation_required";
 if(counts.legacyReservation!==1||counts.proposal!==1||counts.cutover!==1||counts.authorization!==1||counts.voucher!==1)return "journal_review_required";
 return confirmedTimestamp>deadline?"expired_before_attempt_observed":"voucher_recorded_no_attempt_observed";
}
export async function observeGenerationIncident({pool,provider,env={}}={}){
 let c,stage="configuration",observed={};
 try{
 if(env.VERION_GENERATION_INCIDENT_ENABLED!=="true"||env.VERION_GENERATION_WORKER_ENABLED!=="false"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED!=="false"||!generationWorkerGate({pool,role:"payment",env:{...env,VERION_GENERATION_WORKER_ENABLED:"true"}}))return {...closed,status:"incident_observation_disabled"};
 stage="route";await verifyFeeRouteRelease(provider);
 c=await pool.connect();await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");await c.query("SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='90s'");
 stage="journal";await assertGenerationSchemaReady(c,env);
 const counts={};
 for(const [key,table] of Object.entries(tables)){const {rows:[r]}=await c.query("SELECT count(*)::int AS n FROM nevo_robinhood."+table+" WHERE job_id=$1",[t.jobId]);counts[key]=r?.n;}
 const {rows:[job]}=await c.query("SELECT id,status,payer_agent::text,worker_agent::text,reward_wei::text,result->>'digest' AS result_digest FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId]);
 const {rows:[a]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_authorizations WHERE job_id=$1",[t.jobId]);
 const {rows:[v]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_vouchers WHERE job_id=$1",[t.jobId]);
 const {rows:[p]}=await c.query("SELECT deadline,epoch::text FROM nevo_robinhood.protocol_fee_successor_proposals WHERE job_id=$1",[t.jobId]);
 if(!job||job.payer_agent!==t.payerAgent||job.worker_agent!==t.workerAgent||job.reward_wei!==t.rewardWei||"0x"+job.result_digest!==t.evidenceDigest)throw deny();
 stage="canonical_chain";
 const head=await provider.getBlock("latest"),confirmed=await provider.getBlock(head.number-11),router=new Contract(d.router,ROUTER_ABI,provider),wallet=t.feeWalletAddress,jobHash=id("VERION_JOB_V1:"+t.jobId);
 const [settled,confirmedSettled,nonce,pendingNonce,confirmedNonce]=await Promise.all([router.settled(jobHash,{blockTag:head.number}),router.settled(jobHash,{blockTag:confirmed.number}),provider.getTransactionCount(wallet,head.number),provider.getTransactionCount(wallet,"pending"),provider.getTransactionCount(wallet,confirmed.number)]);
 if(!head.hash||!confirmed.hash||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash||(await provider.getNetwork()).chainId!==4663n)throw deny();
 const deadline=Number(p?.deadline),classification=classifyGenerationIncident({counts,settled,confirmedSettled,nonce,pendingNonce,confirmedNonce,confirmedTimestamp:confirmed.timestamp,deadline});
 observed={jobId:t.jobId,jobStatus:job.status,counts,classification,settled,confirmedSettled,nonce,pendingNonce,confirmedNonce,deadline,confirmedTimestamp:confirmed.timestamp,block:head.number};
 if(!["expired_before_attempt_observed","voucher_recorded_no_attempt_observed"].includes(classification))return {...closed,...observed,status:"incident_journal_observed"};
 stage="historical_authorization";
 const pkg=a.package,verifiedAt=Number(a.verified_at),issuedAt=Number(v.issued_at);
 const proof=verifyFeeOperatorPackage({pkg,owner:env.ROUTER_TEST_OWNER,now:verifiedAt});
 if(proof.jobId!==t.jobId||proof.proofDigest!==a.proof_digest||proof.voucherDigest!==a.voucher_digest||v.proof_digest!==a.proof_digest||v.voucher_digest!==a.voucher_digest||pkg.deadline!==deadline||pkg.epoch!==p.epoch||issuedAt<verifiedAt||issuedAt>=deadline)throw deny();
 const typed=routerTypedData({routerAddress:d.router,job,epoch:pkg.epoch,deadline});
 const sig=decryptFeeVoucher({typed,verifier:pkg.consent.verifier,privateKey:env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY,terms:{jobId:t.jobId,proofDigest:a.proof_digest,voucherDigest:a.voucher_digest,keyDigest:env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST},packet:v.packet});
 observed.historicalAuthorizationVerified=true;
 // Find the last confirmed historical block at or before voucher issuance.
 // Never modify deadline or call a signing endpoint to reconstruct the incident.
 stage="historical_block";
 let lo=Math.max(0,head.number-200000),hi=confirmed.number;
 const first=await provider.getBlock(lo);if(!first||first.timestamp>issuedAt)throw deny();
 while(lo<hi){const mid=Math.ceil((lo+hi)/2),block=await provider.getBlock(mid);if(!block)throw deny();if(block.timestamp<=issuedAt)lo=mid;else hi=mid-1;}
 const at=await provider.getBlock(lo);
 if(!at?.hash||at.timestamp<issuedAt-15||at.timestamp>=deadline||at.number>confirmed.number)throw deny();
 observed.historicalBlock=at.number;observed.historicalTimestamp=at.timestamp;
 const tag=toQuantity(at.number),data=route.encodeFunctionData("settleWithFee",[typed.message,sig]),value=toQuantity(BigInt(t.feeWei)),call={from:wallet,to:d.routeAddress,data,value};
 stage="historical_router_voucher";
 if(await router.checkVoucher(typed.message,sig,{blockTag:at.number})!==typed.digest)throw deny();
 observed.historicalVoucherValid=true;
 stage="historical_route_simulation";
 if(await provider.send("eth_call",[call,tag])!=="0x")throw deny();
 observed.historicalRouteSimulationPassed=true;
 stage="historical_estimates";
 // Collect both results independently. No error message or raw RPC
 // response is logged: the calldata contains a historical voucher.
 let total=null;
 try{
  const raw=await provider.send("eth_call",[{from:wallet,to:"0x00000000000000000000000000000000000000c8",value,data:node.encodeFunctionData("gasEstimateComponents",[d.routeAddress,false,data])},tag]);
  if(raw==="0x"){observed.nodeEstimateStatus="empty_response";}
  else{
   const [units,parent,base]=node.decodeFunctionResult("gasEstimateComponents",raw);
   observed.historicalNodeGas=String(units);observed.historicalParentGas=String(parent);observed.historicalNodeBaseFeeWei=String(base);
   if(units<21000n||parent>units)observed.nodeEstimateStatus="invalid_components";
   else if(base!==at.baseFeePerGas)observed.nodeEstimateStatus="base_fee_mismatch";
   else{total=units;observed.nodeEstimateStatus="observed";}
  }
 }catch{observed.nodeEstimateStatus="rpc_or_decode_failed";}
 observed.historicalBaseFeeWei=at.baseFeePerGas===null?null:String(at.baseFeePerGas);
 try{
  const raw=await provider.send("eth_estimateGas",[call,tag]);
  if(typeof raw!=="string"||!/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(raw)||raw.length>66)throw deny();
  const estimate=BigInt(raw);
  if(estimate<21000n||typeof at.baseFeePerGas!=="bigint"||at.baseFeePerGas<=0n)throw deny();
  observed.nativeEstimateStatus="observed";observed.historicalNativeGas=String(estimate);
  const padded=((total!==null&&total>estimate?total:estimate)*120n+99n)/100n;
  const minimum=(at.baseFeePerGas*125n+99n)/100n;
  observed.historicalPaddedGas=String(padded);observed.historicalMinimumNetworkFeeWei=String(padded*at.baseFeePerGas);
  observed.historicalMinimumWithHeadroomWei=String(padded*minimum);
  observed.historicalMinimumWithinCap=padded*minimum<=BigInt(pkg.consent.maxGasWei);
 }catch{observed.nativeEstimateStatus="rpc_or_validation_failed";}
 if((await provider.getBlock(at.number))?.hash!==at.hash)throw deny();
 return {...closed,...observed,status:"incident_historical_estimates_observed"};
 }catch{return {...closed,...observed,status:"incident_observation_blocked",stage};}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
