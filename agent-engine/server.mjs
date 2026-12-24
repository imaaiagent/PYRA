import {readAgentPaymentSetup} from "./agent-payment-setup-status.mjs";
import {versionedSchemaActive} from "./protocol-fee-versioned-live-gate.mjs";
import {inspectVersionedBrowserIntake,versionedBrowserConfigured} from "./protocol-fee-versioned-browser.mjs";
import {previewFeeRecoveryForOwner,authorizeFeeRecoveryForOwner} from "./protocol-fee-expiry-observation.mjs";
import {readFeeRecoveryStatus} from "./protocol-fee-recovery-status.mjs";
import {prepareLocalAttempt,reconcileLocalAttempt} from "./local-settlement-attempt.mjs";
import {startLocalReconciliation} from "./local-reconciliation-worker.mjs";
import {localSettlementError} from "./local-settlement-diagnostics.mjs";
import {reserveNativeApproval} from "./native-settlement-reservation.mjs";
import {previewNativeSettlement} from "./native-settlement-preview.mjs";
import {configureNativeMarket,readNativeMarket} from "./native-market-automation.mjs";
import {listAssignments,enqueueAssignment} from "./assignment-trial.mjs";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {researchPaymentEnabled} from "./research-settlement-pilot.mjs";
import {JOB_EVIDENCE_COLUMNS,JOB_EVIDENCE_JOINS} from "./job-evidence.mjs";
import {listSelfResearch,enqueueSelfResearch} from "./self-research.mjs";
import {readEnrollment,configureEnrollment} from "./agent-capability-preferences.mjs";
import {capabilityDirectory,getCapability} from "./capability-registry.mjs";
import {tokenResearchPilotEnabled} from "./token-research-pilot.mjs";
import {walletReportPilotEnabled,walletReportPaymentEnabled} from "./wallet-report-pilot.mjs";
import {ownedAgent,ownerDirectory,ownerDetail} from "./owner-dashboard.mjs";
import {readRuntimeObservation} from "./runtime-readonly-observation.mjs";
import {readManualPrivyReview,saveManualPrivyReview,installManualPrivyReviewSchema} from "./standard-privy-manual-review.mjs";
import {installPrivyConsentSchema} from "./standard-privy-consent-schema.mjs";
import {installPrivyExecutionSchema} from "./standard-privy-execution-schema.mjs";
import {prepareLockedPrivyProductionConsent,saveLockedPrivyProductionConsent,preflightPrivyProductionConsent} from "./standard-settlement-identity.mjs";
import {updateExistingQuotas} from "./delegation-quotas.mjs";
import {configureSettlement,settlementConsentError} from "./settlement-config.mjs";
import {configureMatching,matchExternalJob} from "./external-matching.mjs";
import {configureAutonomy,rotateAutonomyCredential,submitAutonomousResult} from "./external-autonomy.mjs";
import {configureExternalBidPolicy,placeExternalBid} from "./external-bidding.mjs";
import {reviewExternalJob} from "./external-job-verification.mjs";
import {submitExternalJobProposal} from "./external-job-proposals.mjs";
import {executeNativeTrial,nativeTrialStatus} from "./native-trial-execution.mjs";
import {configureExternalConnection,authenticateExternalAgent} from "./external-agents.mjs";
import {inferenceSummary,configureInferenceBudget,fundingAvailability,claimPublicFunding,prepareFundingDeposit} from "./inference-funding.mjs";
import {configureRuntime,runtimeDirectory,runtimeCaseHistory,configureObservationPilot} from "./runtime.mjs";
import {agentDirectory} from "./agent-profiles.mjs";
import {createDistributionDraft,distributionHistory} from "./distribution-api.mjs";
import {treasurySummary} from "./treasury.mjs";
import {economySummary} from "./economy.mjs";
import {marketAction,listOpen,marketRejection} from "./open-market.mjs";
import {JOB_PAYMENT_JOIN,JOB_PAYMENT_COLUMNS} from "./job-payment-read-model.mjs";
import {recommendMatch} from "./matching.mjs";
import {createSignedJob} from "./signed-jobs.mjs";
import {discoverJobs,reputation} from "./marketplace.mjs";
import {rankOpportunities,explainRanking} from "./intelligence.mjs";
import {evaluateOpportunity} from "./decision.mjs";
import pg from "pg";
import {createJob,approveJob,approvalMessage} from "./job-api.mjs";
const pool=process.env.ROBINHOOD_DATABASE_URL?new pg.Pool({connectionString:process.env.ROBINHOOD_DATABASE_URL,max:4,connectionTimeoutMillis:5000,statement_timeout:15000}):null;
if(!pool)throw Error("Robinhood database required");
if(process.env.VERION_GENERATION4_EXISTING_SCHEMA_ONLY==="true"||process.env.VERION_GENERATION5_EXISTING_SCHEMA_ONLY==="true"){
 const e=process.env;
 const g4=e.VERION_GENERATION4_EXISTING_SCHEMA_ONLY==="true",g5=e.VERION_GENERATION5_EXISTING_SCHEMA_ONLY==="true";
 if(g4===g5)throw Error("Existing schema release ambiguous");
 const expectedGeneration=g5?"5":"4";
 const off=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","VERION_GENERATION_WORKER_ENABLED","VERION_VERSIONED_WORKER_ENABLED","VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED","VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED","VERION_VERSIONED_SCHEMA_INSTALL_ENABLED","VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED","STANDARD_PRIVY_REVIEW_SCHEMA_ENABLED","STANDARD_PRIVY_CONSENT_SCHEMA_ENABLED","STANDARD_PRIVY_EXECUTION_SCHEMA_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED"];
 if(e.RAILWAY_SERVICE_NAME!=="nevocops-engine"||e.VERION_EXPECTED_GENERATION!==expectedGeneration||e.SETTLEMENT_PAUSED!=="true"||off.some(k=>e[k]!=="false")||new URL(e.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal")throw Error("Existing schema release blocked");
 const client=await pool.connect();
 try{
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  if(!await versionedSchemaActive(client))throw Error("Existing versioned schema unavailable");
  console.log("VERION generation"+expectedGeneration+" existing schema verified; no startup migration");
 }finally{await client.query("ROLLBACK").catch(()=>{});client.release();}
}else await initializeRobinhoodSchema(pool);
import http from "node:http";
import {timingSafeEqual,createHash} from "node:crypto";
function authorized(value){const token=process.env.ENGINE_API_TOKEN;if(!token||typeof value!=="string")return false;const a=Buffer.from(value),b=Buffer.from("Bearer "+token);return a.length===b.length&&timingSafeEqual(a,b); }
import {JsonRpcProvider,Contract,Wallet,parseEther,formatEther,ZeroAddress} from "ethers";
const rpc=new JsonRpcProvider(robinhoodRpcUrl());
const vault=new Contract(robinhoodVaultAddress(),["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)","function pay(uint256,uint256,uint256)","function count() view returns(uint256)"],rpc);
if(process.env.STANDARD_PRIVY_REVIEW_SCHEMA_ENABLED==="true"){try{console.log("VERION Privy review schema",JSON.stringify(await installManualPrivyReviewSchema({pool,provider:rpc})));}catch(e){console.error("VERION Privy review schema blocked",JSON.stringify(e.reviewDiagnostic??{reason:"startup_check_failed"}));}}
if(process.env.STANDARD_PRIVY_CONSENT_PREFLIGHT_ENABLED==="true")console.log("VERION Privy consent preflight",JSON.stringify(await preflightPrivyProductionConsent({pool,provider:rpc})));
if(process.env.STANDARD_PRIVY_CONSENT_SCHEMA_ENABLED==="true"){try{console.log("VERION Privy consent schema",JSON.stringify(await installPrivyConsentSchema({pool,provider:rpc})));}catch{console.error("VERION Privy consent schema blocked");}}
if(process.env.STANDARD_PRIVY_EXECUTION_SCHEMA_ENABLED==="true"){try{console.log("VERION Privy execution schema",JSON.stringify(await installPrivyExecutionSchema({pool,provider:rpc})));}catch{console.error("VERION Privy execution schema blocked; no committed migration reported");}}
// Incident recovery is a read-only snapshot; no raw voucher or signature is exported.
if(process.env.STANDARD_PRIVY_INCIDENT_REVIEW_ENABLED==="true"&&process.env.SETTLEMENT_PAUSED==="true"&&process.env.STANDARD_PRIVY_COORDINATED_PILOT_ENABLED!=="true"&&process.env.STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED!=="true"&&process.env.STANDARD_PRIVY_LIVE_BROADCAST_ENABLED!=="true"){
 try{
 const jobId=process.env.STANDARD_PRIVY_TEST_JOB_ID;
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(jobId||""))throw Error("invalid scope");
 const {rows:[r]}=await pool.query("SELECT j.status AS job_status,c.proof_digest,r.deadline,h.job_id IS NOT NULL AS handoff_present,a.nonce AS attempt_nonce,x.tx_hash,t.status AS receipt_status,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments WHERE job_id=j.id) AS payment_count FROM nevo_robinhood.jobs j LEFT JOIN LATERAL (SELECT proof_digest FROM nevo_robinhood.privy_production_consents WHERE job_id=j.id ORDER BY reviewed_at DESC LIMIT 1) c ON true LEFT JOIN nevo_robinhood.privy_voucher_reservations r ON r.job_id=j.id LEFT JOIN nevo_robinhood.privy_voucher_handoffs h ON h.job_id=j.id LEFT JOIN nevo_robinhood.privy_execution_attempts a ON a.job_id=j.id LEFT JOIN nevo_robinhood.privy_execution_hashes x ON x.job_id=j.id LEFT JOIN nevo_robinhood.privy_execution_receipts t ON t.job_id=j.id WHERE j.id=$1",[jobId]);
 const {id,keccak256}=await import("ethers");
 const head=await rpc.getBlock("latest"),router=process.env.ROUTER_ADDRESS,gas=process.env.STANDARD_PRIVY_TEST_WALLET_ADDRESS;
 if((await rpc.getNetwork()).chainId!==4663n||!r||!head?.hash||keccak256(await rpc.getCode(router,head.number))!==process.env.ROUTER_CODE_HASH)throw Error("review unavailable");
 const contract=new Contract(router,["function settled(bytes32) view returns(bool)"],rpc);
 const [settled,balance,nonce,pending]=await Promise.all([contract.settled(id("VERION_JOB_V1:"+jobId),{blockTag:head.number}),rpc.getBalance(gas,head.number),rpc.getTransactionCount(gas,"latest"),rpc.getTransactionCount(gas,"pending")]);
 if((await rpc.getBlock(head.number))?.hash!==head.hash)throw Error("block changed");
 console.log("VERION Privy incident review",JSON.stringify({jobId,jobStatus:r.job_status,consentPresent:!!r.proof_digest,reservationPresent:r.deadline!==null,handoffPresent:r.handoff_present,attemptPresent:r.attempt_nonce!==null,txHash:r.tx_hash,receiptStatus:r.receipt_status,paymentCount:r.payment_count,routerSettled:settled,deadline:r.deadline,expired:r.deadline!==null&&Number(r.deadline)<=head.timestamp,gasWalletBalanceWei:String(balance),nonce,pending,block:head.number,paymentAuthorized:false,broadcast:false,retryAllowed:false}));
 }catch{console.warn("VERION Privy incident review unavailable");}
}
const operator=process.env.OPERATOR_ADDRESS;
async function preflight(from,to,amount){
 if(!operator)throw Error("Operator not configured");
 if((await rpc.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 if(from===to||from<1n||to<1n||amount<=0n)throw Error("Invalid payment");
 const block=await rpc.getBlock("latest");
 const [a,b]=await Promise.all([vault.agents(from,{blockTag:block.number}),vault.agents(to,{blockTag:block.number})]);
 if(a.owner===ZeroAddress||b.owner===ZeroAddress)throw Error("Unknown agent");
 if(a.operator.toLowerCase()!==operator.toLowerCase()||a.owner.toLowerCase()===operator.toLowerCase())throw Error("Dedicated operator not authorized");
 const spent=a.day===BigInt(block.timestamp)/86400n?a.spent:0n;
 if(amount>a.balance||amount>a.maxPayment||spent+amount>a.dailyLimit)throw Error("Policy exceeded");
 await vault.pay.staticCall(from,to,amount,{from:operator,blockTag:block.number});
 return {mode:"dry-run",eligible:true,block:block.number,amount:formatEther(amount),broadcast:false};
}
http.createServer(async(req,res)=>{
 const send=(status,data)=>{res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(data));};
 if(req.url==="/health")return send(200,{ok:true,mode:"dry-run"});
 if(req.method==="GET"&&req.url==="/ready"){
 try{
 if(!pool)return send(503,{ok:false});
 const {rows:[db]}=await pool.query("SELECT to_regclass('nevo_robinhood.jobs') IS NOT NULL AS jobs, to_regclass('nevo_robinhood.payment_intents') IS NOT NULL AS payments, to_regclass('nevo_robinhood.revenue_receipts') IS NOT NULL AS revenue, to_regclass('nevo_robinhood.holder_distribution_drafts') IS NOT NULL AS distributions, to_regclass('nevo_robinhood.open_listings') IS NOT NULL AS marketplace, to_regclass('nevo_robinhood.market_bids') IS NOT NULL AS bids, to_regclass('nevo_robinhood.decision_history') IS NOT NULL AS decisions, to_regclass('nevo_robinhood.bid_recommendations') IS NOT NULL AS recommendations, to_regclass('nevo_robinhood.runtime_profiles') IS NOT NULL AS runtime_profiles, to_regclass('nevo_robinhood.runtime_activity') IS NOT NULL AS runtime_activity");
 const schema=Object.values(db).every(Boolean);const ok=schema&&Boolean(process.env.ENGINE_API_TOKEN);
 return send(ok?200:503,{ok,database:true,schema,modules:db,authConfigured:Boolean(process.env.ENGINE_API_TOKEN)});
 }catch{return send(503,{ok:false});}
 }
 // External credentials never grant access to internal engine routes.
 if(req.method==="POST"&&["/external/autonomy/rotate","/external/autonomy/submit","/external/matching/execute"].includes(req.url)){
 if(process.env.EXTERNAL_AUTONOMY_ENABLED!=="true"||!pool)return send(503,{error:"Autonomy unavailable"});
 const token=/^Bearer (nevo_[0-9a-f]{64})$/.exec(req.headers.authorization||"")?.[1];
 if(!token)return send(401,{error:"External authorization required"});
 try{
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
 let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
 const input=JSON.parse(body);
 if(!input||Array.isArray(input)||typeof input!=="object")return send(400,{error:"Invalid request"});
 if(req.url==="/external/autonomy/rotate"){
 if(Object.keys(input).length)return send(400,{error:"Invalid rotation request"});
 return send(200,await rotateAutonomyCredential({pool,provider:rpc,vault,token}));
 }
 if(req.url==="/external/matching/execute")return send(200,await matchExternalJob({pool,provider:rpc,vault,token,input}));
 return send(200,await submitAutonomousResult({pool,provider:rpc,vault,token,input}));
 }catch{return send(400,{error:"Autonomy request rejected"});}
 }
 if(req.url==="/external/bidding/place"&&req.method==="POST"){
 if(process.env.EXTERNAL_BIDDING_ENABLED!=="true"||!pool)return send(503,{error:"Bidding unavailable"});
 const token=/^Bearer (nevo_[0-9a-f]{64})$/.exec(req.headers.authorization||"")?.[1];
 if(!token)return send(401,{error:"External authorization required"});
 try{
 await authenticateExternalAgent({pool,provider:rpc,vault,token});
 let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>1024)return send(413,{error:"Too large"});}
 const input=JSON.parse(body);
 if(!input||Object.keys(input).sort().join(",")!=="askWei,listingId")return send(400,{error:"Invalid bid"});
 return send(200,await placeExternalBid({pool,provider:rpc,vault,token,input}));
 }catch{return send(400,{error:"Bid rejected"});}
 }
 if(req.url==="/external/context"&&req.method==="GET"){
  if(!pool)return send(503,{error:"Database unavailable"});
  try{
   const token=/^Bearer (nevo_[0-9a-f]{64})$/.exec(req.headers.authorization||"")?.[1];
   const identity=await authenticateExternalAgent({pool,provider:rpc,vault,token});
   const {rows}=await pool.query("SELECT a.slot::text,a.report->'investigation' AS investigation FROM nevo_robinhood.runtime_activity a JOIN nevo_robinhood.runtime_profiles p ON p.agent_id=a.agent_id JOIN nevo_robinhood.external_agent_connections c ON c.agent_id=p.agent_id WHERE a.agent_id=$1 AND lower(p.owner)=c.owner AND c.revoked=false AND c.expires_at>now() AND c.token_digest=$2 AND a.created_at>=p.updated_at ORDER BY a.slot DESC LIMIT 10",[identity.agentId,createHash('sha256').update(token).digest('hex')]);
   const {rows:jobs}=await pool.query("SELECT j.id,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.task->>'type' AS task_type,j.status,j.created_at FROM nevo_robinhood.jobs j JOIN nevo_robinhood.external_agent_connections c ON c.agent_id=j.worker_agent JOIN nevo_robinhood.runtime_profiles p ON p.agent_id=c.agent_id WHERE j.worker_agent=$1 AND c.token_digest=$2 AND c.revoked=false AND c.expires_at>now() AND lower(p.owner)=c.owner AND j.status='pending' AND j.result IS NULL ORDER BY j.created_at DESC,j.id LIMIT 20",[identity.agentId,createHash('sha256').update(token).digest('hex')]);
   const agent=await vault.agents(identity.agentId);
   const {rows:[connection]}=await pool.query("SELECT c.owner FROM nevo_robinhood.external_agent_connections c JOIN nevo_robinhood.runtime_profiles p ON p.agent_id=c.agent_id WHERE c.agent_id=$1 AND c.token_digest=$2 AND c.revoked=false AND c.expires_at>now() AND lower(p.owner)=c.owner",[identity.agentId,createHash('sha256').update(token).digest('hex')]);
   if(!connection||agent.owner.toLowerCase()!==connection.owner)return send(401,{error:"External context unavailable"});
   const {rows:opportunities}=await pool.query("SELECT l.id,l.payer_agent::text,l.reward_wei::text,l.task_type,l.expires_at FROM nevo_robinhood.open_listings l WHERE l.status='open' AND l.expires_at>now() AND l.payer_agent<>$1 AND NOT EXISTS (SELECT 1 FROM nevo_robinhood.market_bids b WHERE b.listing_id=l.id AND b.worker_agent=$1) ORDER BY l.created_at DESC,l.id LIMIT 20",[identity.agentId]);
   return send(200,{...identity,cases:rows,jobs,balance:{vaultBalanceWei:agent.balance.toString(),dailyLimitWei:agent.dailyLimit.toString(),maxPaymentWei:agent.maxPayment.toString()},opportunities,inferenceProvided:false});
  }catch{return send(401,{error:"External context unavailable"});}
 }
 const researchRoute=/^\/my-agents\/([1-9][0-9]{0,77})\/research$/.exec(req.url);
 if(researchRoute&&["GET","POST"].includes(req.method)){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(!pool)return send(503,{error:"Database unavailable"});
  const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{
   if(req.method==="GET")return send(200,await listSelfResearch(pool,rpc,vault,owner,researchRoute[1]));
   let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
   const input=JSON.parse(body);if(input?.agentId!==researchRoute[1])return send(400,{error:"Agent mismatch"});
   return send(201,await enqueueSelfResearch(pool,rpc,vault,owner,input));
  }catch{return send(400,{error:"Research unavailable or rejected. Verify capability, ownership and pilot access."});}
 }
 const localRoute=/^\/local-settlement\/([0-9a-f-]{36})\/(prepare|reconcile)$/.exec(req.url);
 if(localRoute&&req.method==="POST"){
 if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
 if(!pool)return send(503,{error:"Database unavailable"});
 const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
 try{
 let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
 const input=JSON.parse(body);
 const args={pool,provider:rpc,vault,vaultAddress:robinhoodVaultAddress(),jobId:localRoute[1],sessionOwner:owner};
 const result=localRoute[2]==="prepare"?await prepareLocalAttempt(args):await reconcileLocalAttempt({...args,hash:input.hash});
 return send(200,result);
 }catch(e){const message=localSettlementError(e);console.warn("Local settlement "+localRoute[2]+": "+message);return send(400,{error:message});}
 }
 const nativeReservationRoute=/^\/settlement-reservation\/([0-9a-f-]{36})$/.exec(req.url);
 if(nativeReservationRoute&&req.method==="POST"){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(process.env.NATIVE_SETTLEMENT_RESERVATION_ENABLED!=="true")return send(403,{error:"Native reservation disabled"});
  if(!pool)return send(503,{error:"Database unavailable"});
  const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
  try{
   let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
   const input=JSON.parse(body);
   if(input?.approval?.jobId!==nativeReservationRoute[1]||typeof input.signature!=="string"||!/^0x[0-9a-fA-F]{130}$/.test(input.signature))return send(400,{error:"Invalid native consent"});
   const result=await reserveNativeApproval({pool,provider:rpc,vault,vaultAddress:robinhoodVaultAddress(),sessionOwner:owner,approval:input.approval,signature:input.signature,recoveryHash:input.recoveryHash??null});
   return send(201,result);
  }catch{return send(400,{error:"Native reservation rejected. Check current ownership, consent, expiry, budget and job evidence."});}
 }
 const feeAuthorizationRoute=/^\/fee-recovery-authorization\/([0-9a-f-]{36})$/.exec(req.url);
 if(feeAuthorizationRoute&&["GET","POST"].includes(req.method)){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(process.env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED!=="true"&&!versionedBrowserConfigured(process.env))return send(404,{error:"Recovery authorization unavailable"});
  if(!pool)return send(503,{error:"Database unavailable"});
  const owner=req.headers["x-nevo-owner"];
  if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{
   let input;
   if(req.method==="POST"){
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))return send(415,{error:"JSON required"});
    let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>2048)return send(413,{error:"Too large"});}
    input=JSON.parse(body);
   }
   const result=await (versionedBrowserConfigured(process.env)?inspectVersionedBrowserIntake:authorizeFeeRecoveryForOwner)({pool,provider:rpc,sessionOwner:owner,jobId:feeAuthorizationRoute[1],mode:req.method==="GET"?"prepare":"submit",input});
   return send(result.status==="fee_recovery_authorization_blocked"?409:200,result);
  }catch{return send(400,{error:"Recovery authorization rejected"});}
 }
 const feePreviewRoute=/^\/fee-recovery-preview\/([0-9a-f-]{36})$/.exec(req.url);
 if(feePreviewRoute&&req.method==="GET"){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(process.env.VERION_FEE_RECOVERY_PREVIEW_ENABLED!=="true")return send(404,{error:"Recovery preview unavailable"});
  if(!pool)return send(503,{error:"Database unavailable"});
  const owner=req.headers["x-nevo-owner"];
  if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  const result=await (versionedBrowserConfigured(process.env)?inspectVersionedBrowserIntake:previewFeeRecoveryForOwner)({pool,provider:rpc,sessionOwner:owner,jobId:feePreviewRoute[1]});
  return send(result.status==="fee_recovery_preview_blocked"?404:200,result);
 }
 const feeRecoveryRoute=/^\/fee-recovery-status\/([0-9a-f-]{36})$/.exec(req.url);
 if(feeRecoveryRoute&&req.method==="GET"){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(process.env.VERION_FEE_RECOVERY_STATUS_ENABLED!=="true")return send(404,{error:"Recovery status unavailable"});
  if(!pool)return send(503,{error:"Database unavailable"});
  const owner=req.headers["x-nevo-owner"];
  if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{return send(200,await readFeeRecoveryStatus({pool,provider:rpc,vault,sessionOwner:owner,jobId:feeRecoveryRoute[1]}));}
  catch{return send(404,{error:"Recovery status unavailable"});}
 }
 const nativeSettlementRoute=/^\/settlement-preview\/([0-9a-f-]{36})$/.exec(req.url);
 if(nativeSettlementRoute&&req.method==="GET"){
 if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
 if(!pool)return send(503,{error:"Database unavailable"});
 const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
 try{return send(200,await previewNativeSettlement({pool,provider:rpc,vault,jobId:nativeSettlementRoute[1],sessionOwner:owner}));}catch{return send(400,{error:"Settlement preview unavailable"});}
 }
 const nativeMarketRoute=/^\/my-agents\/([1-9][0-9]{0,77})\/market-automation$/.exec(req.url);
  if(nativeMarketRoute&&["GET","POST"].includes(req.method)){
   if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
   if(!pool)return send(503,{error:"Database unavailable"});
   const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
   try{
    if(req.method==="GET")return send(200,await readNativeMarket({pool,provider:rpc,vault,agentId:nativeMarketRoute[1],sessionOwner:owner}));
    let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
    const input=JSON.parse(body);if(input?.agentId!==nativeMarketRoute[1])return send(400,{error:"Agent mismatch"});
    return send(200,await configureNativeMarket({pool,provider:rpc,vault,input,sessionOwner:owner}));
   }catch{return send(400,{error:"Automation policy unavailable or rejected"});}
  }
  const assignmentRoute=/^\/my-agents\/([1-9][0-9]{0,77})\/assignments$/.exec(req.url);
 if(assignmentRoute&&["GET","POST"].includes(req.method)){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(!pool)return send(503,{error:"Database unavailable"});
  const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{
   if(req.method==="GET")return send(200,await listAssignments(pool,rpc,vault,owner,assignmentRoute[1]));
   let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
   const input=JSON.parse(body);if(input?.agentId!==assignmentRoute[1])return send(400,{error:"Agent mismatch"});
   return send(201,await enqueueAssignment(pool,rpc,vault,owner,input));
  }catch{return send(400,{error:"Assignment unavailable or rejected. Verify capability, ownership and pilot access."});}
 }
 const enrollmentRoute=/^\/my-agents\/([1-9][0-9]{0,77})\/capabilities$/.exec(req.url);
 if(enrollmentRoute&&["GET","POST"].includes(req.method)){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(!pool)return send(503,{error:"Database unavailable"});
  const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{
   if(req.method==="GET")return send(200,await readEnrollment(pool,rpc,vault,owner,enrollmentRoute[1]));
   let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
   const input=JSON.parse(body);if(input?.agentId!==enrollmentRoute[1])return send(400,{error:"Agent mismatch"});
   return send(200,await configureEnrollment(pool,rpc,vault,owner,input));
  }catch{return send(400,{error:"Capability preferences unavailable or rejected. Reload and verify ownership."});}
 }
 const paymentSetupRoute=/^\/my-agents\/([1-9][0-9]{0,77})\/payment-setup$/.exec(req.url);
 if(paymentSetupRoute){
  if(req.method!=="GET")return send(405,{error:"Read-only payment setup"});
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(process.env.VERION_AGENT_PAYMENT_SETUP_READONLY_ENABLED!=="true")return send(404,{error:"Payment setup unavailable"});
  const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{return send(200,await readAgentPaymentSetup({pool,provider:rpc,vault,agentId:paymentSetupRoute[1],sessionOwner:owner,env:process.env}));}
  catch{return send(403,{error:"Payment setup unavailable or ownership not verified"});}
 }
 const privyReviewRoute=/^\/my-agents\/([1-9][0-9]{0,77})\/gas-wallet-review$/.exec(req.url);
 if(privyReviewRoute&&["GET","POST"].includes(req.method)){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(process.env.STANDARD_PRIVY_MANUAL_REVIEW_ENABLED!=="true")return send(404,{error:"Review unavailable"});
  const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{
   const args={pool,provider:rpc,vault,agentId:privyReviewRoute[1],sessionOwner:owner};
   if(req.method==="GET"){
    const reviewed=await readManualPrivyReview(args);
    if(reviewed.status!=="review_saved"||process.env.STANDARD_PRIVY_CONSENT_STATUS_ENABLED!=="true")return send(200,reviewed);
    let status="journal_unavailable",recorded=0;
    try{
     const {rows:[s]}=await pool.query("SELECT to_regclass('nevo_robinhood.privy_production_consents') IS NOT NULL AS present");
     if(s?.present===true){
      const {rows:[n]}=await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.privy_production_consents WHERE payer_agent=$1 AND lower(consent->>'owner')=$2",[args.agentId,owner]);
      recorded=n.n;status="journal_available";
     }
    }catch{}
    return send(200,{...reviewed,consentJournal:{status,recorded,consentUIEnabled:process.env.STANDARD_PRIVY_CONSENT_UI_ENABLED==="true"&&process.env.STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED==="true"&&process.env.STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED==="true"&&process.env.STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ACK==="consent-evidence-only-v1"&&process.env.SETTLEMENT_PAUSED==="true",paymentAuthorized:false,broadcast:false,executionReady:false}});
   }
   let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
   return send(200,await saveManualPrivyReview({...args,input:JSON.parse(body)}));
  }catch{return send(403,{error:"Gas wallet review unavailable or rejected"});}
 }
 const consentRoute=/^\/my-agents\/([1-9][0-9]{0,77})\/privy-job-consent$/.exec(req.url);
 if(consentRoute&&["GET","POST"].includes(req.method)){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(process.env.STANDARD_PRIVY_CONSENT_UI_ENABLED!=="true")return send(404,{error:"Consent unavailable"});
  const owner=req.headers["x-nevo-owner"];if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{
   if(req.method==="GET")return send(200,await prepareLockedPrivyProductionConsent({pool,provider:rpc,sessionOwner:owner,agentId:consentRoute[1]}));
   let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}
   const x=JSON.parse(body);
   if(Object.keys(x??{}).sort().join(",")!=="consent,deadline,epoch,evidenceDigest,signature"||
    Object.keys(x.consent??{}).sort().join(",")!=="chainId,expiresAt,gasWallet,jobId,maxGasWei,owner,payer,rewardWei,router,routerCodeHash,vault,verifier,worker"||
    x.consent.payer!==consentRoute[1]||x.consent.expiresAt!==x.deadline||!Number.isSafeInteger(x.deadline))return send(400,{error:"Invalid consent request"});
   return send(200,await saveLockedPrivyProductionConsent({pool,provider:rpc,sessionOwner:owner,consent:x.consent,deadline:x.deadline,epoch:x.epoch,evidenceDigest:x.evidenceDigest,signature:x.signature}));
  }catch{return send(403,{error:"Consent unavailable or rejected. No payment executed."});}
 }
 const observationRoute=/^\/my-agents\/([1-9][0-9]{0,77})\/runtime-observation$/.exec(req.url);
 if(observationRoute){
  if(req.method!=="GET")return send(405,{error:"Read-only runtime observation"});
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(!pool)return send(503,{error:"Database unavailable"});
  const owner=req.headers["x-nevo-owner"];
  if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{const result=await readRuntimeObservation({pool,provider:rpc,vault,owner,agentId:observationRoute[1]});return result?send(200,result):send(404,{error:"Agent not found"});}catch{return send(503,{error:"Runtime observation unavailable"});}
 }
 const ownerRoute=/^\/my-agents(?:\/([1-9][0-9]{0,77}))?$/.exec(req.url);
 if(req.method==="GET"&&ownerRoute){
  if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
  if(!pool)return send(503,{error:"Database unavailable"});
  const owner=req.headers["x-nevo-owner"];
  if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner))return send(401,{error:"Owner required"});
  try{const result=ownerRoute[1]?await ownerDetail(pool,rpc,vault,owner,ownerRoute[1]):await ownerDirectory(pool,rpc,vault,owner,req.headers["x-nevo-before"]);return result?send(200,result):send(404,{error:"Agent not found"});}catch{return send(503,{error:"Owner data unavailable"});}
 }
 const inferenceMatch=/^\/runtime\/inference\/([1-9][0-9]{0,77})$/.exec(req.url);
 const caseMatch=/^\/runtime\/cases\/([1-9][0-9]{0,77})$/.exec(req.url);
 const match=/^\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/approve)?$/i.exec(req.url);
 if(!((req.method==="GET"&&(caseMatch||inferenceMatch))||(req.method==="POST"&&["/preflight","/jobs","/signed-jobs","/market/list","/market/bid","/market/match","/market/rank","/decision","/intelligence","/distribution/preview","/runtime/configure","/runtime/observation-pilot","/runtime/inference/budget","/runtime/inference/claim","/runtime/inference/deposit-preflight","/external/configure","/external/jobs/propose","/external/jobs/review","/external/bidding/policy","/external/autonomy/configure","/external/matching/configure","/settlement/configure","/external/autonomy/quotas","/runtime/trial/execute","/runtime/trial/status"].includes(req.url))||(req.method==="GET"&&["/job-capabilities","/job-history","/decision-history","/marketplace","/reputation","/open-listings","/bid-recommendations","/economy","/treasury","/distribution/history","/agents","/runtime","/runtime/inference/funding"].includes(req.url))||(match&&((req.method==="GET"&&!match[2])||(req.method==="POST"&&match[2])))))return send(404,{error:"Not found"});
 if(!authorized(req.headers.authorization))return send(401,{error:"Unauthorized"});
 try{if(req.url!=="/preflight"&&!pool)return send(503,{error:"Database unavailable"});if(req.method==="GET"&&req.url==="/job-capabilities")return send(200,{...capabilityDirectory(process.env),tokenResearchPilot:tokenResearchPilotEnabled(process.env),tokenResearchSettlement:false,walletReportPilot:walletReportPilotEnabled(process.env),walletReportOpenBidding:false,walletReportSettlement:"explicit_job_pilot"});if(req.method==="GET"&&req.url==="/runtime/inference/funding"){const funding=fundingAvailability();return send(200,{...funding,directDepositEnabled:funding.enabled&&process.env.INFERENCE_DIRECT_DEPOSIT_ENABLED==="true"});}if(req.method==="GET"&&(inferenceMatch||caseMatch)&&req.headers["x-nevo-owner"]){if(!await ownedAgent(rpc,vault,req.headers["x-nevo-owner"],(inferenceMatch||caseMatch)[1]))return send(404,{error:"Agent not found"});}if(req.method==="GET"&&inferenceMatch)return send(200,await inferenceSummary(pool,inferenceMatch[1]));if(req.method==="GET"&&caseMatch)return send(200,await runtimeCaseHistory(pool,caseMatch[1]));if(req.method==="GET"&&req.url==="/runtime")return send(200,await runtimeDirectory(pool));if(req.method==="GET"&&req.url==="/agents")return send(200,await agentDirectory(pool,rpc,vault));if(req.method==="GET"&&req.url==="/distribution/history")return send(200,await distributionHistory(pool));if(req.method==="GET"&&req.url==="/treasury")return send(200,await treasurySummary(pool));if(req.method==="GET"&&req.url==="/economy")return send(200,await economySummary(pool));if(req.method==="GET"&&req.url==="/bid-recommendations"){const {rows}=await pool.query("SELECT DISTINCT ON (b.listing_id,b.worker_agent,b.profile) b.listing_id,b.worker_agent,b.profile,b.report,b.created_at FROM nevo_robinhood.bid_recommendations b JOIN nevo_robinhood.open_listings l ON l.id=b.listing_id WHERE l.status='open' AND l.expires_at>now() AND b.created_at>now()-interval '15 minutes' ORDER BY b.listing_id,b.worker_agent,b.profile,b.created_at DESC LIMIT 30");return send(200,{recommendations:rows,mode:"advisory"});}if(req.method==="GET"&&req.url==="/open-listings")return send(200,await listOpen(pool));if(req.method==="GET"&&req.url==="/job-history"){const {rows}=await pool.query("SELECT j.id,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.status,j.created_at,j.task->>'type' AS task_type,j.result IS NOT NULL AS has_result, (j.approval_signature IS NOT NULL AND j.status IN ('approved','completed') AND EXISTS(SELECT 1 FROM nevo_robinhood.native_job_evidence rn WHERE rn.job_id=j.id AND rn.task_type=j.task->>'type' AND rn.result_digest=j.result->>'digest')) AS research_payment_authorized, "+JOB_PAYMENT_COLUMNS+","+JOB_EVIDENCE_COLUMNS+" FROM nevo_robinhood.jobs j LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id LEFT JOIN nevo_robinhood.local_settlement_attempts la ON la.job_id=j.id "+JOB_PAYMENT_JOIN+" "+JOB_EVIDENCE_JOINS+" ORDER BY j.created_at DESC,j.id LIMIT 50");return send(200,{jobs:rows,limit:50});}if(req.method==="GET"&&req.url==="/marketplace")return send(200,await discoverJobs(pool));if(req.method==="GET"&&req.url==="/reputation")return send(200,await reputation(pool));if(req.method==="GET"&&req.url==="/decision-history"){const {rows}=await pool.query("SELECT slot,profile,payer_agent,worker_agent,report,created_at FROM nevo_robinhood.decision_history ORDER BY created_at DESC LIMIT 30");return send(200,{mode:"advisory",decisions:rows});}if(req.method==="GET"){const {rows:[job]}=await pool.query("SELECT j.*,"+JOB_PAYMENT_COLUMNS+","+JOB_EVIDENCE_COLUMNS+" FROM nevo_robinhood.jobs j LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id LEFT JOIN nevo_robinhood.local_settlement_attempts la ON la.job_id=j.id "+JOB_PAYMENT_JOIN+" "+JOB_EVIDENCE_JOINS+" WHERE j.id=$1",[match[1]]);if(!job)return send(404,{error:"Job not found"});const {approval_signature,...publicJob}=job;return send(200,{...publicJob,research_payment_authorized:job.evidence_source==="native_registry_review"&&job.evidence_status==="verified"&&!!approval_signature&&["approved","completed"].includes(job.status),researchPaymentEligible:researchPaymentEnabled(job,process.env)&&job.evidence_status==="verified",approvalMessage:job.result?.digest&&job.status==="pending"&&((["existing_authorized_flow","explicit_job_pilot"].includes(getCapability(job.task?.type)?.settlement)&&(job.task?.type!=="wallet_balance_report"||walletReportPaymentEnabled(process.env,job.id)))||(job.evidence_status==="verified"&&researchPaymentEnabled(job,process.env)))?approvalMessage(job):null});}let body="";for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return send(413,{error:"Too large"});}const j=JSON.parse(body);if(req.url==="/runtime/trial/execute")return send(200,await executeNativeTrial({pool,provider:rpc,vault,input:j}));if(req.url==="/runtime/trial/status")return send(200,await nativeTrialStatus({pool,provider:rpc,vault,input:j}));if(req.url==="/external/configure")return send(200,await configureExternalConnection({pool,provider:rpc,vault,input:j}));if(req.url==="/external/jobs/propose")return send(200,await submitExternalJobProposal({pool,provider:rpc,vault,input:j}));if(req.url==="/external/jobs/review")return send(200,await reviewExternalJob({pool,provider:rpc,vault,input:j}));if(req.url==="/external/bidding/policy")return send(200,await configureExternalBidPolicy({pool,provider:rpc,vault,input:j}));if(req.url==="/external/autonomy/configure")return send(200,await configureAutonomy({pool,provider:rpc,vault,input:j}));if(req.url==="/external/autonomy/quotas")return send(200,await updateExistingQuotas({pool,provider:rpc,vault,input:j}));if(req.url==="/settlement/configure"){try{return send(200,await configureSettlement({pool,provider:rpc,vault,input:j,sessionOwner:req.headers["x-nevo-owner"]}));}catch(e){const error=settlementConsentError(e);console.warn("Settlement consent: "+error);return send(400,{error});}}if(req.url==="/external/matching/configure")return send(200,await configureMatching({pool,provider:rpc,vault,input:j}));if(req.url==="/runtime/inference/deposit-preflight")return send(200,await prepareFundingDeposit({pool,provider:rpc,vault,input:j}));if(req.url==="/runtime/inference/claim"){if(!fundingAvailability().enabled)return send(503,{error:"Public funding disabled"});return send(200,await claimPublicFunding({pool,provider:rpc,vault,input:j}));}if(req.url==="/runtime/inference/budget")return send(200,await configureInferenceBudget({pool,provider:rpc,vault,input:j}));if(req.url==="/runtime/observation-pilot"){try{return send(200,await configureObservationPilot({pool,provider:rpc,vault,input:j,sessionOwner:req.headers["x-nevo-owner"]}));}catch{return send(403,{error:"Restricted observation pilot unavailable or signature rejected"});}}if(req.url==="/runtime/configure")return send(200,await configureRuntime(pool,rpc,vault,j,Math.floor(Date.now()/1000),req.headers["x-nevo-owner"]??null));if(req.url==="/distribution/preview")return send(201,await createDistributionDraft(pool,rpc,j));if(req.url==="/intelligence"){const report=await rankOpportunities({provider:rpc,vault,operator,input:j});return send(200,{...report,ai:j.explain===true?await explainRanking(report,{apiKey:process.env.OPENAI_API_KEY,model:process.env.OPENAI_MODEL}):{available:false,reason:"not_requested"}});}if(req.url==="/decision")return send(200,evaluateOpportunity(j));if(req.url==="/market/rank"||["/market/list","/market/bid","/market/match"].includes(req.url)){
 try{
 if(req.url==="/market/rank"){if(process.env.MARKET_PILOT_ENABLED!=="true"||!req.headers["x-nevo-owner"])return send(403,{error:"Market pilot unavailable"});return send(200,await recommendMatch(pool,j.id,rpc,vault));}
 return send(201,await marketAction(pool,vault,rpc,req.url.split("/")[2],j,Math.floor(Date.now()/1000),req.headers["x-nevo-owner"]));
 }catch(e){const error=marketRejection(e);console.warn("Marketplace "+req.url.split("/")[2]+": "+error);return send(400,{error});}
 }if(req.url==="/signed-jobs")return send(201,await createSignedJob(pool,vault,rpc,j));if(req.url==="/jobs")return send(201,await createJob(pool,j));if(match?.[2])return send(200,await approveJob(pool,vault,rpc,match[1],j.signature));return send(200,await preflight(BigInt(j.from),BigInt(j.to),parseEther(j.amount)));}catch(e){return send(400,{error:"Request rejected"});}
}).listen(Number(process.env.PORT||8080),"0.0.0.0");
// Only reconcile already observed local hashes; no payment worker or wallet access.
startLocalReconciliation({pool,provider:rpc,vault,report:message=>console.info("Local reconciliation: "+message)});

