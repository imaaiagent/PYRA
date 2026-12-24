import {verifyFreshFeeEnvelope} from "./protocol-fee-fresh-envelope.mjs";
import {probeFeeWalletIdentity} from "./protocol-fee-wallet-binding.mjs";
import {assertRuntimeQuorum} from "./protocol-fee-runtime-quorum.mjs";
import {parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
import {createPublicKey} from "node:crypto";
import {Transaction} from "ethers";
import {assertVersionedSchemaActive,assertVersionedNoAttempt} from "./protocol-fee-versioned-live-gate.mjs";
import {quoteVerifiedFeeCall} from "./protocol-fee-exact-quote.mjs";
import {openIncidentArchiveReader,safeArchiveFailure} from "./protocol-fee-archive-reader.mjs";
// Post-incident diagnostic only. No owner request, journal mutation, voucher
// issuance, transaction signing, broadcast, replacement or retry.
import {readFileSync} from "node:fs";
import {Contract,Interface,getAddress,id,toQuantity,keccak256} from "ethers";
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
// Only return fixed categories, never error text, calldata or endpoint URLs.
export function classifyIncidentRpcError(error){
 const codes=[error?.code,error?.info?.error?.code,error?.error?.code];
 const messages=[error?.shortMessage,error?.reason,error?.message,error?.info?.error?.message,error?.error?.message].filter(x=>typeof x==="string").join(" ").toLowerCase();
 if(/historical.state.unavailable|missing trie node|pruned|state (is )?not available|historical state|no state available|archive node/.test(messages))return "historical_state_unavailable";
 if(/inactive policy|job already settled|recipient not allowed|router total or max limit|router daily limit|gas budget exceeded/.test(messages))return "contract_policy_reverted";
 if(codes.includes("CALL_EXCEPTION")||/execution reverted/.test(messages))return "contract_call_reverted";
 if(codes.includes(-32601)||codes.includes("UNSUPPORTED_OPERATION"))return "rpc_method_unsupported";
 if(codes.includes(-32602))return "rpc_invalid_params";
 if(codes.includes("TIMEOUT")||/timeout|timed out/.test(messages))return "rpc_timeout";
 if(/rate limit|too many requests|429/.test(messages))return "rpc_rate_limited";
 return "rpc_or_validation_failed";
}
export async function observeGenerationIncident({pool,provider,env={}}={}){
 let c,archive,stage="configuration",observed={};
 const versioned=env.VERION_VERSIONED_INCIDENT_ENABLED==="true";
 try{
 if((versioned?env.VERION_VERSIONED_INCIDENT_ENABLED:env.VERION_GENERATION_INCIDENT_ENABLED)!=="true"||(versioned&&(env.VERION_VERSIONED_WORKER_ENABLED!=="false"||env.VERION_VERSIONED_AUTHORIZATION_ENABLED!=="false"))||env.VERION_GENERATION_WORKER_ENABLED!=="false"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED!=="false"||!generationWorkerGate({pool,role:"payment",env:{...env,VERION_GENERATION_WORKER_ENABLED:"true"}}))return {...closed,status:"incident_observation_disabled"};
 stage="route";await verifyFeeRouteRelease(provider);
 c=await pool.connect();await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");await c.query("SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='90s'");
 stage="journal";await assertGenerationSchemaReady(c,env);
 const counts={};
 for(const [key,table] of Object.entries(tables)){const {rows:[r]}=await c.query("SELECT count(*)::int AS n FROM nevo_robinhood."+table+" WHERE job_id=$1",[t.jobId]);counts[key]=r?.n;}
 const {rows:[job]}=await c.query("SELECT id,status,payer_agent::text,worker_agent::text,reward_wei::text,result->>'digest' AS result_digest FROM nevo_robinhood.jobs WHERE id=$1",[t.jobId]);
 let a,v,p;
 if(versioned){
  await assertVersionedSchemaActive(c,env);
  const {rows:[current]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[t.jobId]);
  if(current?.generation!==3)throw deny();
  a=current;p={deadline:current.deadline,epoch:String(current.epoch)};
  ({rows:[v]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=$1 AND generation=$2",[t.jobId,current.generation]));
  for(const [key,table] of Object.entries({versionedAttempt:"protocol_fee_versioned_attempts",versionedHash:"protocol_fee_versioned_hashes",versionedOutcome:"protocol_fee_versioned_outcomes"})){
   const {rows:[r]}=await c.query("SELECT count(*)::int AS n FROM nevo_robinhood."+table+" WHERE job_id=$1",[t.jobId]);counts[key]=r?.n;
  }
  counts.versionedAuthorization=1;counts.versionedVoucher=v?1:0;
 }else{
  ({rows:[a]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_authorizations WHERE job_id=$1",[t.jobId]));
  ({rows:[v]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_vouchers WHERE job_id=$1",[t.jobId]));
  ({rows:[p]}=await c.query("SELECT deadline,epoch::text FROM nevo_robinhood.protocol_fee_successor_proposals WHERE job_id=$1",[t.jobId]));
 }
 if(!job||job.payer_agent!==t.payerAgent||job.worker_agent!==t.workerAgent||job.reward_wei!==t.rewardWei||"0x"+job.result_digest!==t.evidenceDigest)throw deny();
 stage="canonical_chain";
 const head=await provider.getBlock("latest"),confirmed=await provider.getBlock(head.number-11),router=new Contract(d.router,ROUTER_ABI,provider),wallet=t.feeWalletAddress,jobHash=id("VERION_JOB_V1:"+t.jobId);
 const [settled,confirmedSettled,nonce,pendingNonce,confirmedNonce]=await Promise.all([router.settled(jobHash,{blockTag:head.number}),router.settled(jobHash,{blockTag:confirmed.number}),provider.getTransactionCount(wallet,head.number),provider.getTransactionCount(wallet,"pending"),provider.getTransactionCount(wallet,confirmed.number)]);
 if(!head.hash||!confirmed.hash||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(confirmed.number))?.hash!==confirmed.hash||(await provider.getNetwork()).chainId!==4663n)throw deny();
 const deadline=Number(p?.deadline);let classification=classifyGenerationIncident({counts,settled,confirmedSettled,nonce,pendingNonce,confirmedNonce,confirmedTimestamp:confirmed.timestamp,deadline});
 if(versioned){if(counts.versionedHash||counts.versionedOutcome)classification="receipt_reconciliation_required";else if(counts.versionedAttempt)classification="attempt_reconciliation_required";else if(counts.versionedVoucher!==1||![counts.versionedAttempt,counts.versionedHash,counts.versionedOutcome].every(n=>n===0))classification="journal_review_required";}
 observed={jobId:t.jobId,generation:versioned?3:2,jobStatus:job.status,counts,classification,settled,confirmedSettled,nonce,pendingNonce,confirmedNonce,deadline,confirmedTimestamp:confirmed.timestamp,block:head.number};
 if(classification!=="expired_before_attempt_observed")return {...closed,...observed,status:"incident_journal_observed"};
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
 let lo=d.deploymentBlock,hi=confirmed.number;
 // The known incident block can be pinned explicitly, but only when its
 // canonical timestamp brackets the immutable voucher issuance.
 if(env.VERION_ARCHIVE_INCIDENT_BLOCK&&!versioned){
  if(!/^[1-9][0-9]{0,15}$/.test(env.VERION_ARCHIVE_INCIDENT_BLOCK))throw deny();
  lo=Number(env.VERION_ARCHIVE_INCIDENT_BLOCK);hi=lo;
  if(!Number.isSafeInteger(lo)||lo<d.deploymentBlock||lo>=confirmed.number)throw deny();
 }else{
  const first=await provider.getBlock(lo);if(!first||first.timestamp>issuedAt)throw deny();
  while(lo<hi){const mid=Math.ceil((lo+hi)/2),block=await provider.getBlock(mid);if(!block)throw deny();if(block.timestamp<=issuedAt)lo=mid;else hi=mid-1;}
 }
 const at=await provider.getBlock(lo),after=await provider.getBlock(lo+1);
 if(!at?.hash||!after?.hash||after.parentHash!==at.hash||at.timestamp>issuedAt||after.timestamp<=issuedAt||at.timestamp<issuedAt-15||at.timestamp>=deadline||at.number>=confirmed.number)throw deny();
 stage="archive_identity";
 observed.historicalBlock=at.number;observed.historicalTimestamp=at.timestamp;
 try{archive=await openIncidentArchiveReader({primary:provider,block:at,env});}catch(error){return {...closed,...observed,status:"incident_archive_identity_blocked",stage,archiveReason:safeArchiveFailure(error)};}
 const historical=archive.reader,historicalRouter=new Contract(d.router,ROUTER_ABI,historical);
 observed.historicalReader=archive.source;
 observed.historicalBlock=at.number;observed.historicalTimestamp=at.timestamp;
 const tag=toQuantity(at.number),data=route.encodeFunctionData("settleWithFee",[typed.message,sig]),value=toQuantity(BigInt(t.feeWei)),call={from:wallet,to:d.routeAddress,data,value};
 // Independent harmless historical-state capability check. Header access
 // alone does not prove that state at the block remains available.
 stage="historical_state_probe";
 try{
  const code=await historical.getCode(d.router,at.number);
  const vault=await historicalRouter.vault({blockTag:at.number});
  observed.historicalStateStatus=keccak256(code)===d.routerCodeHash&&getAddress(vault)===getAddress(d.vault)?"observed":"state_identity_mismatch";
 }catch(error){observed.historicalStateStatus=classifyIncidentRpcError(error);}
 if(observed.historicalStateStatus!=="observed")return {...closed,...observed,status:"incident_historical_state_unavailable",stage};
 stage="historical_router_voucher";
 try{observed.historicalVoucherValid=await historicalRouter.checkVoucher(typed.message,sig,{blockTag:at.number})===typed.digest;observed.historicalVoucherStatus=observed.historicalVoucherValid?"observed":"digest_mismatch";}
 catch(error){observed.historicalVoucherStatus=classifyIncidentRpcError(error);}
 stage="historical_route_simulation";
 try{observed.historicalRouteSimulationPassed=await historical.send("eth_call",[call,tag])==="0x";observed.historicalRouteStatus=observed.historicalRouteSimulationPassed?"observed":"unexpected_response";}
 catch(error){observed.historicalRouteStatus=classifyIncidentRpcError(error);}
 // Both checks must succeed before interpreting a fee estimate.
 if(observed.historicalVoucherValid!==true||observed.historicalRouteSimulationPassed!==true)return {...closed,...observed,status:"incident_historical_simulation_unverified",stage};
 stage="historical_estimates";
 // Collect both results independently. No error message or raw RPC
 // response is logged: the calldata contains a historical voucher.
 let total=null;
 try{
  const raw=await historical.send("eth_call",[{from:wallet,to:"0x00000000000000000000000000000000000000c8",value,data:node.encodeFunctionData("gasEstimateComponents",[d.routeAddress,false,data])},tag]);
  if(raw==="0x"){observed.nodeEstimateStatus="empty_response";}
  else{
   const [units,parent,base]=node.decodeFunctionResult("gasEstimateComponents",raw);
   observed.historicalNodeGas=String(units);observed.historicalParentGas=String(parent);observed.historicalNodeBaseFeeWei=String(base);
   if(units<21000n||parent>units)observed.nodeEstimateStatus="invalid_components";
   else if(base!==at.baseFeePerGas)observed.nodeEstimateStatus="base_fee_mismatch";
   else{total=units;observed.nodeEstimateStatus="observed";}
  }
 }catch(error){observed.nodeEstimateStatus=classifyIncidentRpcError(error);}
 observed.historicalBaseFeeWei=at.baseFeePerGas===null?null:String(at.baseFeePerGas);
 try{
  const raw=await historical.send("eth_estimateGas",[call,tag]);
  if(typeof raw!=="string"||!/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(raw)||raw.length>66)throw deny();
  const estimate=BigInt(raw);
  if(estimate<21000n||typeof at.baseFeePerGas!=="bigint"||at.baseFeePerGas<=0n)throw deny();
  observed.nativeEstimateStatus="observed";observed.historicalNativeGas=String(estimate);
  const padded=((total!==null&&total>estimate?total:estimate)*120n+99n)/100n;
  const minimum=(at.baseFeePerGas*125n+99n)/100n;
  observed.historicalPaddedGas=String(padded);observed.historicalMinimumNetworkFeeWei=String(padded*at.baseFeePerGas);
  observed.historicalMinimumWithHeadroomWei=String(padded*minimum);
  observed.historicalMinimumWithinCap=padded*minimum<=BigInt(pkg.consent.maxGasWei);
 }catch(error){observed.nativeEstimateStatus=classifyIncidentRpcError(error);}
 if((await provider.getBlock(at.number))?.hash!==at.hash||(await historical.getBlock(at.number))?.hash!==at.hash)throw deny();
 if(versioned){
  // Historical samples are pinned to issuance, not the actual failing
  // live block. Use a second canonical sample ~10 seconds later to
  // evaluate the same budget envelope against realistic fee movement.
  const later=await historical.getBlock(Math.min(at.number+40,confirmed.number));
  if(later?.hash&&later.timestamp>=at.timestamp&&later.timestamp-at.timestamp<=15&&later.timestamp<deadline){
   observed.historicalLaterBaseFeeWei=String(later.baseFeePerGas);
   observed.historicalLaterTimestamp=later.timestamp;
   observed.quoteReplay=await replayArchivedFeeQuote({primary:provider,historical,at,later,pkg,typed,proof,signature:sig,jobId:t.jobId});
   if(observed.quoteReplay.status==="archive_quote_replay_passed")observed.executionRehearsal=await rehearseArchivedExecution({primary:provider,historical,at,later,pkg,typed,signature:sig,quote:observed.quoteReplay,env});
  }
 }
 return {...closed,...observed,status:"incident_historical_estimates_observed"};
 }catch{return {...closed,...observed,status:"incident_observation_blocked",stage};}finally{archive?.close();if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}

// Replay only: the archive adapter cannot send a transaction, sign or
// access unpinned state. Fee suggestions are sampled now (not historical).
// This checks the quote algorithm against a real historical paid-route call,
// not live execution readiness or a current exact quote.
export async function replayArchivedFeeQuote({primary,historical,at,later,pkg,typed,proof,signature,jobId}={}){
 const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,referenceOnly:true};
 const blocked={...closed,status:"archive_quote_replay_blocked"};
 try{
  if(jobId!==t.jobId||pkg?.consent?.jobId!==jobId||proof?.jobId!==jobId||proof.voucherDigest!==typed.digest||!at?.hash||!later?.hash||later.number<=at.number||later.timestamp<at.timestamp||later.timestamp-at.timestamp>15||later.timestamp>=pkg.deadline||typeof later.baseFeePerGas!=="bigint")return blocked;
  for(const sample of [at,later]){
   const p=await primary.getBlock(sample.number),h=await historical.getBlock(sample.number);
   if(p?.hash!==sample.hash||h?.hash!==sample.hash||p.baseFeePerGas!==sample.baseFeePerGas||h.baseFeePerGas!==sample.baseFeePerGas||p.timestamp!==sample.timestamp||h.timestamp!==sample.timestamp)return blocked;
  }
  if((await primary.getNetwork()).chainId!==4663n||(await historical.getNetwork()).chainId!==4663n)return blocked;
  const wallet=pkg.ownerReview.binding.gasWallet;
  const stateTag=tag=>tag==="latest"||tag==="pending"?later.number:tag===at.number?at.number:(()=>{throw deny();})();
  const expectedData=route.encodeFunctionData("settleWithFee",[typed.message,signature]),expectedValue=toQuantity(BigInt(pkg.feeTerms.feeWei)),expectedNodeData=node.encodeFunctionData("gasEstimateComponents",[d.routeAddress,false,expectedData]);
  const feeData=await primary.getFeeData();
  const adapter={
   getNetwork:()=>historical.getNetwork(),
   getBlock:tag=>historical.getBlock(tag==="latest"?later.number:stateTag(tag)),
   getTransactionCount:(address,tag)=>{if(getAddress(address)!==getAddress(wallet))throw deny();return historical.getTransactionCount(address,stateTag(tag));},
   getBalance:(address,tag)=>{if(getAddress(address)!==getAddress(wallet))throw deny();return historical.getBalance(address,stateTag(tag));},
   getFeeData:async()=>feeData,
   send:(method,params)=>{
    const [call,tag]=params??[];
    if(params?.length!==2||tag!==toQuantity(at.number)||!call||getAddress(call.from)!==getAddress(wallet)||call.value!==expectedValue)throw deny();
    if(!((method==="eth_call"||method==="eth_estimateGas")&&call.to===d.routeAddress&&call.data===expectedData)&&!(method==="eth_call"&&call.to==="0x00000000000000000000000000000000000000c8"&&call.data===expectedNodeData))throw deny();
    return historical.send(method,params);
   }
  };
  const result=await quoteVerifiedFeeCall({provider:adapter,head:at,b:pkg.ownerReview.binding,c:pkg.consent,t:typed,proof:{feeWei:pkg.feeTerms.feeWei,maxTotalWei:pkg.feeTerms.maxTotalWei,proofDigest:proof.proofDigest},verifierSignature:signature,deadline:pkg.deadline,allowBoundedDrift:true});
  if((await primary.getBlock(at.number))?.hash!==at.hash||(await primary.getBlock(later.number))?.hash!==later.hash)return blocked;
  return {...closed,status:result.status==="exact_fee_quote_observed"?"archive_quote_replay_passed":result.status==="exact_fee_budget_blocked"?"archive_quote_replay_budget_blocked":"archive_quote_replay_blocked",feeSuggestionsSample:"current",headBlock:at.number,tipBlock:later.number,gasLimit:result.gasLimit??null,maxFeePerGas:result.maxFeePerGas??null,maxPriorityFeePerGas:result.maxPriorityFeePerGas??null,maximumNetworkFeeWei:result.maximumNetworkFeeWei??null,budgetBaseFeeWei:result.budgetBaseFeeWei??null,tipBaseFeeWei:result.tipBaseFeeWei??null,gasBudgetCovered:result.gasBudgetCovered??result.status==="exact_fee_quote_observed",walletBalanceCovered:result.walletBalanceCovered??result.status==="exact_fee_quote_observed"};
 }catch(error){
  const allowed=["wallet_snapshot","route_simulation","node_components","base_fee_comparison","native_estimate","final_freshness","fee_budget"];
  return {...blocked,detailStage:allowed.includes(error?.quoteStage)?error.quoteStage:null};
 }
}

// Production read-only rehearsal: genuine current Privy GET checks plus
// historic exact transaction simulation. Never calls the signing endpoint,
// never constructs a request signed by the production runtime key.
export async function rehearseArchivedExecution({primary,historical,at,later,pkg,typed,signature,quote,env={},fetchImpl=globalThis.fetch}={}){
 const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,referenceOnly:true,signingTested:false,journalWriteTested:false};
 let stage="gate";const started=Date.now(),timings={};
 try{
  if(env.VERION_VERSIONED_INCIDENT_ENABLED!=="true"||env.VERION_VERSIONED_WORKER_ENABLED!=="false"||env.VERION_VERSIONED_AUTHORIZATION_ENABLED!=="false"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||quote?.status!=="archive_quote_replay_passed"||pkg.consent.jobId!==t.jobId)throw deny();
  const b=pkg.ownerReview.binding,legacy=pkg.ownerReview.legacy;
  // GET only, exact reviewed provider origin and exact paths.
  const allowed=new Set(["https://api.privy.io/v1/policies/"+b.policyId,"https://api.privy.io/v1/wallets/"+b.walletId,"https://api.privy.io/v1/key_quorums/"+b.signerId]);
  const read=async(url,options)=>{if(!allowed.has(url)||options?.method!=="GET"||options?.redirect!=="error")throw deny();return fetchImpl(url,options);};
  stage="provider_identity";let ms=Date.now();
  const snapshot=await probeFeeWalletIdentity({binding:b,legacy,provider:primary,env:{...env,VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true"},fetchImpl:read});
  timings.providerIdentityMs=Date.now()-ms;
  if(snapshot.status!=="fee_wallet_identity_observed"||snapshot.snapshotsMatch!==true)throw deny();
  stage="runtime_quorum";ms=Date.now();
  const fingerprint=k=>createPublicKey(parsePrivyAuthorizationKey(k)).export({format:"der",type:"spki"}).toString("base64");
  const fp=fingerprint(env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY),secret=env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET;
  for(const other of [env.STANDARD_PRIVY_RUNTIME_AUTH_KEY,env.STANDARD_PRIVY_POLICY_ADMIN_AUTH_KEY])if(other&&fingerprint(other)===fp)throw deny();
  if(!secret||secret===env.STANDARD_PRIVY_READONLY_APP_SECRET||secret===env.STANDARD_PRIVY_RUNTIME_APP_SECRET)throw deny();
  const response=await read("https://api.privy.io/v1/key_quorums/"+b.signerId,{method:"GET",headers:{Authorization:"Basic "+Buffer.from(b.appId+":"+secret).toString("base64"),"privy-app-id":b.appId,Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw deny();
  const raw=await response.text();if(Buffer.byteLength(raw)>65536)throw deny();assertRuntimeQuorum(JSON.parse(raw),b.signerId,fp);
  timings.runtimeQuorumMs=Date.now()-ms;
  stage="historical_envelope";ms=Date.now();
  const data=route.encodeFunctionData("settleWithFee",[typed.message,signature]),value=BigInt(pkg.feeTerms.feeWei),unsigned=Transaction.from({type:2,chainId:4663,to:d.routeAddress,data,value,nonce:pkg.approval.terms.nonce,gasLimit:BigInt(quote.gasLimit),maxFeePerGas:BigInt(quote.maxFeePerGas),maxPriorityFeePerGas:BigInt(quote.maxPriorityFeePerGas),accessList:[]}).unsignedSerialized;
  const routerAbi=new Interface(ROUTER_ABI),voucherData=routerAbi.encodeFunctionData("checkVoucher",[typed.message,signature]);
  // Each stage reuses exactly the same unsigned envelope against a
  // different historical canonical block; no current voucher is forged.
  const stages=[];
  const blocks=[later,await historical.getBlock(later.number+80),await historical.getBlock(later.number+160)];
  for(const [index,block] of blocks.entries()){
   if(!block?.hash||block.timestamp>=pkg.deadline||block.timestamp<later.timestamp||(await primary.getBlock(block.number))?.hash!==block.hash)throw deny();
   const tags=tag=>tag==="latest"||tag==="pending"?block.number:tag===at.number||tag===block.number?tag:(()=>{throw deny();})();
   const adapter={
    getNetwork:()=>historical.getNetwork(),getBlock:tag=>historical.getBlock(tags(tag)),
    getCode:(address,tag)=>{if(![d.routeAddress,d.router,b.gasWallet].map(getAddress).includes(getAddress(address)))throw deny();return historical.getCode(address,tags(tag));},
    getBalance:(address,tag)=>{if(getAddress(address)!==getAddress(b.gasWallet))throw deny();return historical.getBalance(address,tags(tag));},
    getTransactionCount:(address,tag)=>{if(getAddress(address)!==getAddress(b.gasWallet))throw deny();return historical.getTransactionCount(address,tags(tag));},
    send:(method,params)=>{const [call,tag]=params??[];if(params?.length!==2||tag!==toQuantity(block.number))throw deny();
     if(method==="eth_call"&&call.to===d.router&&call.data===voucherData)return historical.send(method,params);
     if(!["eth_call","eth_estimateGas"].includes(method)||call.to!==d.routeAddress||call.data!==data||getAddress(call.from)!==getAddress(b.gasWallet)||call.value!==toQuantity(value))throw deny();
     return historical.send(method,params);}
   };
   stage=["before_attempt","before_signing","before_broadcast"][index];const begin=Date.now();
   const checked=await verifyFreshFeeEnvelope({provider:adapter,unsigned,observation:{block:at.number,blockHash:at.hash,now:at.timestamp,nonce:pkg.approval.terms.nonce},binding:b,expectedVoucherDigest:typed.digest,deadline:pkg.deadline,approvalExpiresAt:pkg.approval.terms.expiresAt,clock:()=>block.timestamp*1000});
   stages.push({stage,block:block.number,secondsSinceQuote:block.timestamp-at.timestamp,gasEstimate:checked.gasEstimate,elapsedMs:Date.now()-begin});
  }
  timings.historicalEnvelopeMs=Date.now()-ms;
  return {...closed,status:"archive_execution_rehearsal_passed",providerSnapshotsMatch:true,runtimeQuorumMatches:true,stages,timings,totalMs:Date.now()-started};
 }catch{return {...closed,status:"archive_execution_rehearsal_blocked",stage,timings,totalMs:Date.now()-started};}
}
