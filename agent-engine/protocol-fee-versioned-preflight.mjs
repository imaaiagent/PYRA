// Pre-consent diagnostic: reads the prior archive result and fresh canonical
// chain state. Never signs, creates a voucher, mutates DB or authorizes spend.
import {readFileSync} from "node:fs";
import {Contract,id} from "ethers";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {assertGenerationNoExecution} from "./protocol-fee-generation-live-scope.mjs";
import {readCanonicalJobFeeScope} from "./protocol-fee-job-scope.mjs";
import {planExactFeeEnvelope,selectConservativeQuoteBaseFee} from "./protocol-fee-exact-quote.mjs";
import {inspectVersionedFrozenSchema} from "./protocol-fee-versioned-schema.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,exactSettlementQuote:false,authorizationAvailable:false};
const deny=()=>Error("Pre-consent budget blocked");
const quantity=x=>{if(typeof x!=="string"||!/^[1-9][0-9]{0,77}$/.test(x))throw deny();return BigInt(x);};
export function planHistoricalReferenceBudget({incident,head,feeData,balanceWei,maxGasWei,maxTotalWei,rewardWei,feeWei}={}){
 if(incident?.status!=="incident_historical_estimates_observed"||incident.historicalReader!=="archive"||incident.historicalAuthorizationVerified!==true||incident.historicalVoucherValid!==true||incident.historicalRouteSimulationPassed!==true||incident.nativeEstimateStatus!=="observed"||!["observed","base_fee_mismatch"].includes(incident.nodeEstimateStatus)||typeof head?.baseFeePerGas!=="bigint"||head.baseFeePerGas<=0n)throw deny();
 const native=quantity(incident.historicalNativeGas),node=quantity(incident.historicalNodeGas),historicalBase=selectConservativeQuoteBaseFee({blockBaseFee:quantity(incident.historicalBaseFeeWei),nodeBaseFee:quantity(incident.historicalNodeBaseFeeWei),allowBoundedDrift:true});
 const parent=BigInt(incident.historicalParentGas);if(parent<0n||parent>node)throw deny();
 const baseFee=head.baseFeePerGas>historicalBase?head.baseFeePerGas:historicalBase;
 const p=planExactFeeEnvelope({gasEstimate:node>native?node:native,parentGas:parent,baseFee,feeData,maxGasWei,balanceWei,feeWei});
 return {...closed,status:p.covered&&rewardWei+p.maximumWalletDebitWei<=maxTotalWei?"reference_budget_covered":"reference_budget_blocked",referenceGasLimit:String(p.gasLimit),budgetBaseFeeWei:String(baseFee),maximumNetworkFeeWei:String(p.maximumNetworkFeeWei),gasBudgetCovered:p.gasBudgetCovered,walletBalanceCovered:p.walletBalanceCovered,ownerTotalCovered:rewardWei+p.maximumWalletDebitWei<=maxTotalWei};
}
export async function observeVersionedPreflight({pool,provider,env={},incident}={}){
 let c,stage="gate";
 try{
  if(env.VERION_VERSIONED_PREFLIGHT_ENABLED!=="true"||env.VERION_GENERATION_INCIDENT_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_GENERATION_WORKER_ENABLED!=="false"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED!=="false"||env.RAILWAY_SERVICE_NAME!=="nevocops-payment-worker"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal")return {...closed,status:"versioned_preflight_disabled"};
  stage="incident";if(incident?.jobId!==t.jobId||incident.classification!=="expired_before_attempt_observed"||incident.settled!==false||incident.confirmedSettled!==false||incident.nonce!==0||incident.pendingNonce!==0||incident.confirmedNonce!==0)throw deny();
  stage="route";await verifyFeeRouteRelease(provider);
  c=await pool.connect();await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='45s'");
  stage="journal";await assertGenerationNoExecution(c);
  const schema=await inspectVersionedFrozenSchema(c);if(!["versioned_schema_absent","versioned_schema_frozen"].includes(schema.status))throw deny();
  stage="current_scope";
  const head=await provider.getBlock("latest");
  const priorDeadline=incident.deadline;
  if(!head?.hash||!Number.isSafeInteger(priorDeadline)||head.timestamp<=priorDeadline)throw deny();
  const scope=await readCanonicalJobFeeScope({client:c,provider,jobId:t.jobId,sessionOwner:env.ROUTER_TEST_OWNER,deadline:head.timestamp+300,maxGasWei:"10000000000000",maxTotalWei:"20020000000000"});
  if(scope.status!=="job_fee_scope_reviewed_only")return {...closed,status:"versioned_preflight_scope_blocked",stage};
  const sampled=scope.candidate.head,confirmed=await provider.getBlock(sampled.number-11),router=new Contract(d.router,ROUTER_ABI,provider),wallet=t.feeWalletAddress,jobHash=id("VERION_JOB_V1:"+t.jobId);
  if(!confirmed?.hash||confirmed.timestamp<=priorDeadline||await router.settled(jobHash,{blockTag:sampled.number})!==false||await router.settled(jobHash,{blockTag:confirmed.number})!==false||await provider.getTransactionCount(wallet,confirmed.number)!==0||scope.scope.nonce!==0)throw deny();
  stage="reference_budget";
  const plan=planHistoricalReferenceBudget({incident,head:sampled,feeData:await provider.getFeeData(),balanceWei:scope.gasWalletBalanceWei,maxGasWei:BigInt(scope.scope.maxGasWei),maxTotalWei:BigInt(scope.scope.maxTotalWei),rewardWei:BigInt(t.rewardWei),feeWei:BigInt(t.feeWei)});
  const tip=await provider.getBlock("latest");
  if(!tip?.hash||tip.timestamp<sampled.timestamp||tip.timestamp-sampled.timestamp>15||tip.baseFeePerGas>BigInt(plan.budgetBaseFeeWei)||(await provider.getBlock(sampled.number))?.hash!==sampled.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash||await provider.getTransactionCount(wallet,"latest")!==0||await provider.getTransactionCount(wallet,"pending")!==0)throw deny();
  return {...plan,jobId:t.jobId,schemaStatus:schema.status,block:sampled.number,canonicalScopeVerified:true,previousExpiryConfirmed:true,referenceOnly:true};
 }catch{return {...closed,status:"versioned_preflight_blocked",stage};}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
