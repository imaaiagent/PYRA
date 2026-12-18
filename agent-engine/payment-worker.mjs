import {runVersionedSchemaActivation} from "./protocol-fee-versioned-activation.mjs";
import {runFrozenVersionedSchemaRelease} from "./protocol-fee-versioned-schema.mjs";
import {observeVersionedPreflight} from "./protocol-fee-versioned-preflight.mjs";
import {observeGenerationIncident} from "./protocol-fee-generation-incident.mjs";
import {observeGenerationReadiness} from "./protocol-fee-generation-readiness.mjs";
import {runGenerationSchemaActivation} from "./protocol-fee-generation-activation.mjs";
import {runGenerationWorkerTick} from "./protocol-fee-generation-worker.mjs";
import {runGenerationSchemaRelease} from "./protocol-fee-generation-schema.mjs";
import {diagnoseHistoricalPrivyHandoff} from "./standard-privy-handoff.mjs";
import {runCoordinatedPrivyPilot,reviewPrivyPilotBudget} from "./standard-privy-coordinated-pilot.mjs";
import {inspectPrivyWorkerConfig} from "./standard-privy-worker-config-audit.mjs";
import {executePrivyPaymentOnce,livePrivyPaymentGate} from "./standard-privy-payment-execution.mjs";
import {reconcilePrivyAccounting} from "./standard-privy-accounting.mjs";
import {probeConfiguredBundler} from "./agent-aa-capability.mjs";
import {probePrivyConnection} from "./standard-privy-connection.mjs";
import {probePrivyPolicy} from "./standard-privy-policy-probe.mjs";
import {probePrivyWallet} from "./standard-privy-wallet-probe.mjs";
import {probePrivyEnforcement} from "./standard-privy-enforcement-probe.mjs";
import {discoverPrivyPilotJobs} from "./standard-privy-job-discovery.mjs";
import {auditPrivySettlement} from "./standard-privy-settlement-audit.mjs";
import {auditStandardProduction} from "./standard-production-audit.mjs";
import {applyStandardSchema} from "./standard-schema-migration.mjs";
import {auditRouterPilot} from "./router-pilot-readiness.mjs";
import {assertRouterServiceRole} from "./router-queue-config.mjs";
import {runRouterRuntimeTick} from "./router-runtime-pilot.mjs";
import {assertRouterPilot} from "./router-pilot-worker.mjs";
import {Contract} from "ethers";
import {nativeExecutionEnabled,stageNativePayment} from "./native-settlement-stage.mjs";
import {recoverNativePayment} from "./native-settlement-recovery.mjs";
import {assertMigrationPaymentsDisabled} from "./robinhood-runtime.mjs";
import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {RESEARCH_PAYMENT_TYPES,researchPaymentEnabled} from "./research-settlement-pilot.mjs";
import {walletReportPaymentEnabled} from "./wallet-report-pilot.mjs";
import {loadSettlementOperatorsFromEnv,inspectSettlementOperators} from "./settlement-operators.mjs";
import pg from "pg";
import { JsonRpcProvider, Wallet } from "ethers";
import { stagePayment, recoverPayment } from "./payment-store.mjs";
import {reconcilePayment} from "./payment.mjs";
import {readNativePilotReceipt} from "./native-pilot-receipt.mjs";
import { settlementExecutionEnabled } from "./settlement-execution.mjs";
import {nativeAutonomousTarget} from "./native-autonomous-execution.mjs";
import {settlementDryRunEnabled,previewAutonomousSettlement} from "./settlement-approval.mjs";
import { setTimeout as delay } from "node:timers/promises";
if (!process.env.ROBINHOOD_DATABASE_URL) throw Error("DATABASE_URL required");
if(process.env.ROBINHOOD_SETTLEMENT_RELEASE!=="true")assertMigrationPaymentsDisabled();
assertRouterServiceRole(process.env,"relayer");
const routerMode=process.env.ROUTER_RUNTIME_ENABLED==="true";
if(process.env.ROUTER_BROADCAST_PILOT_ENABLED==="true")throw Error("Live fixed-bounty relay disabled pending agent-funded full-cost settlement");
let routerSigner,routerCursor;
if(routerMode){
 assertRouterPilot(process.env,process.env.ROUTER_TEST_JOB_ID,process.env.ROUTER_TEST_OWNER);
 if(process.env.ROUTER_BROADCAST_PILOT_ENABLED==="true"){
  if(!/^0x[0-9a-fA-F]{64}$/.test(process.env.ROUTER_RELAYER_PRIVATE_KEY||""))throw Error("Dedicated router relayer key required");
  routerSigner=new Wallet(process.env.ROUTER_RELAYER_PRIVATE_KEY);
  if(routerSigner.address.toLowerCase()!==process.env.ROUTER_RELAYER_ADDRESS?.toLowerCase())throw Error("Router relayer key mismatch");
 }
}
const enabled=false;
const delegated=process.env.ROBINHOOD_SETTLEMENT_RELEASE==="true"&&settlementExecutionEnabled(process.env);
const native=nativeExecutionEnabled(process.env);
if(native&&delegated)throw Error("Choose exactly one settlement execution mode");
const nativeJob=process.env.NATIVE_SETTLEMENT_TEST_JOB_ID;
if(native&&!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(nativeJob||""))throw Error("Explicit native pilot job required");
const testJob=process.env.PAYMENT_TEST_JOB_ID;
const researchJob=delegated&&process.env.RESEARCH_MANUAL_SETTLEMENT_ENABLED==="true"?process.env.RESEARCH_PAYMENT_JOB_ID:null;
const reportJob=delegated&&walletReportPaymentEnabled(process.env)?process.env.WALLET_REPORT_PAYMENT_JOB_ID:null;
if(enabled&&delegated)throw Error("Choose exactly one payment execution mode");
if(enabled&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(testJob||""))throw Error("Explicit test job required");
const pool=new pg.Pool({connectionString:process.env.ROBINHOOD_DATABASE_URL,max:2});
const provider=new JsonRpcProvider(robinhoodRpcUrl());
let stop=false;
let dryRunContext=null,nextDryRun=0;
async function runDryRun(){
 if(stop||!dryRunContext||!settlementDryRunEnabled(process.env)||Date.now()<nextDryRun)return;
 try{if(process.env.NATIVE_AUTONOMOUS_TEST_JOB_ID){const proof=await readNativePilotReceipt({pool,provider,reconcile:reconcilePayment,env:process.env});console.log("Native pilot receipt:",JSON.stringify(proof));}const preview=await previewAutonomousSettlement({pool,provider,...dryRunContext});console.log("Autonomous settlement dry run:",preview.status,JSON.stringify(preview.agents));}catch{console.warn("Autonomous settlement dry run unavailable");}finally{nextDryRun=Date.now()+60000;}
}
for(const s of ["SIGINT","SIGTERM"])process.on(s,()=>{stop=true;});
try{
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 // Explicit schema-only release. Default disabled. Do not enter the
 // regular worker loop if the requested migration cannot be verified.
 if(process.env.VERION_GENERATION_SCHEMA_INSTALL_ENABLED==="true"){
  const schema=await runGenerationSchemaRelease({pool,provider,env:process.env});
  console.log("VERION generation schema release",JSON.stringify(schema));
  if(schema.status!=="generation_schema_installed_frozen")throw Error("Generation schema release blocked");
 }
 if(process.env.VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED==="true"){
  const activated=await runGenerationSchemaActivation({pool,provider,env:process.env});
  console.log("VERION generation schema activation",JSON.stringify(activated));
  if(activated.status!=="generation_schema_exact_job_activated")throw Error("Generation schema activation blocked");
 }
 if(process.env.STANDARD_PRIVY_HISTORICAL_DIAGNOSTIC_ENABLED==="true")console.log("VERION Privy historical diagnostic",JSON.stringify(await diagnoseHistoricalPrivyHandoff({pool,provider})));
 if(process.env.STANDARD_PRIVY_WORKER_CONFIG_AUDIT_ENABLED==="true")console.log("VERION Privy worker config",JSON.stringify(inspectPrivyWorkerConfig(process.env,"payment")));
 // Opt-in observational check using existing Railway credentials. No AA
 // signer, job reservation, UserOperation submission or migration is started.
 if(process.env.AA_CAPABILITY_PROBE_ENABLED==="true"){
  console.log("VERION AA capability",JSON.stringify(await probeConfiguredBundler()));
 }
 if(process.env.STANDARD_SCHEMA_MIGRATION_ENABLED==="true"){
  try{console.log("VERION standard schema migration",JSON.stringify(await applyStandardSchema({pool,provider})));}
  catch{console.error("VERION standard schema migration blocked; no committed migration reported");}
 }
 if(process.env.STANDARD_PRIVY_CONNECTION_PROBE_ENABLED==="true")console.log("VERION Privy connection",JSON.stringify(await probePrivyConnection({provider})));
 if(process.env.STANDARD_PRIVY_POLICY_PROBE_ENABLED==="true")console.log("VERION Privy policy",JSON.stringify(await probePrivyPolicy({provider})));
 if(process.env.STANDARD_PRIVY_WALLET_PROBE_ENABLED==="true")console.log("VERION Privy wallet",JSON.stringify(await probePrivyWallet({provider})));
 if(process.env.STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED==="true")console.log("VERION Privy enforcement probe",JSON.stringify(await probePrivyEnforcement({pool,provider})));
 if(process.env.STANDARD_PRIVY_SETTLEMENT_AUDIT_ENABLED==="true")console.log("VERION Privy settlement audit",JSON.stringify(await auditPrivySettlement({pool,provider})));
 if(process.env.STANDARD_PRIVY_JOB_DISCOVERY_ENABLED==="true")console.log("VERION Privy job discovery",JSON.stringify(await discoverPrivyPilotJobs({pool,provider})));
 if(process.env.STANDARD_PRODUCTION_AUDIT_ENABLED==="true"){
  console.log("VERION standard production audit",JSON.stringify(await auditStandardProduction({pool,provider})));
 }
 if(process.env.ROUTER_READINESS_AUDIT_ENABLED==="true")await auditRouterPilot({pool,provider:provider,role:"relayer"});
 if(routerMode){
  console.log("Restricted router payment worker; legacy paths disabled");
  while(!stop){
   try{
    const result=await runRouterRuntimeTick({pool,provider,signer:routerSigner,cursor:routerCursor});
    routerCursor=result.recovery?.nextCursor??routerCursor;
    console.log("Router payment runtime:",result.status,result.relay?.status??"");
   }catch{console.error("Router payment runtime blocked; inspect pilot configuration");}
   if(!stop)await delay(15000);
  }
 }else{
 const signer=enabled?new Wallet(process.env.OPERATOR_PRIVATE_KEY,provider):null;
 if(enabled&&signer.address.toLowerCase()!=="0x614d46db9e4799d93e22a6c8b4b199294ed8b936")throw Error("Wrong test operator");
 let operators=new Map();
 if(delegated||native||process.env.SETTLEMENT_SIGNER_READINESS_ENABLED==="true"||settlementDryRunEnabled(process.env)){
 try{
 const configured=loadSettlementOperatorsFromEnv(process.env,provider);
 const readinessVault=new Contract(robinhoodVaultAddress(),["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const checked=await inspectSettlementOperators({operators:configured,vault:readinessVault,provider});
 for(const result of checked.results)console.log("Settlement signer readiness:",result.agentId,result.status);
 if(process.env.SETTLEMENT_SIGNER_READINESS_ENABLED==="true")for(const m of checked.mismatches)console.log("Settlement signer public addresses:",m.agentId,"configured",m.configuredAddress,"expected",m.expectedAddress);
 if(settlementDryRunEnabled(process.env)&&!delegated&&!native){
 const operatorAddresses=new Map();for(const [id,signer] of checked.eligible)operatorAddresses.set(id,await signer.getAddress());
 dryRunContext={vault:readinessVault,operatorAddresses};await runDryRun();
 }
 if(delegated||native)operators=checked.eligible;
 }catch{console.error("Pilot signer configuration or readiness rejected; read-only recovery");}
 }
 console.log(delegated&&operators.size>0?"Pilot settlement execution enabled":native&&operators.size>0?"Native pilot settlement execution enabled":enabled?"Test payment execution enabled":"Read-only payment monitoring");
 // A one-shot exact-job execution. Restart may inspect the journal but
 // cannot acquire a second execution attempt or issue a new transaction.
 let privyAccountingEnv=process.env;
 if(process.env.STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED==="true"){
 const allowed=livePrivyPaymentGate(process.env);
 const result=await executePrivyPaymentOnce({pool,provider});
 console.log("VERION Privy payment execution",JSON.stringify(result));
 if(allowed){
 const {STANDARD_PRIVY_RUNTIME_AUTH_KEY,STANDARD_PRIVY_RUNTIME_APP_SECRET,STANDARD_PRIVY_HANDOFF_PRIVATE_KEY,...observations}=process.env;
 privyAccountingEnv={...observations,STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"false",STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED:"false",STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED:"false"};
 }
 }
 let nextPrivyAccounting=0,lastPrivyAccountingStatus="";

 let nextCoordinatedPrivy=0,lastCoordinatedPrivyStatus="";
 if(process.env.STANDARD_PRIVY_PILOT_BUDGET_REVIEW_ENABLED==="true")console.log("VERION Privy pilot budget",JSON.stringify(await reviewPrivyPilotBudget({provider})));
 if(process.env.VERION_GENERATION_READINESS_ENABLED==="true")console.log("VERION generation readiness",JSON.stringify(await observeGenerationReadiness({pool,provider:provider,role:"payment",env:process.env})));
 if(process.env.VERION_VERSIONED_READINESS_ENABLED==="true"){
  const readiness=await observeGenerationReadiness({pool,provider,role:"payment",env:process.env,versioned:true});
  console.log("VERION versioned readiness",JSON.stringify(readiness));
 }
 // Activation independently obtains a fresh read-only observation while
 // keeping the activation flag hidden only from that diagnostic gate.
 if(process.env.VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED==="true"){
  const readiness=await observeGenerationReadiness({pool,provider,role:"payment",env:{...process.env,VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED:"false",VERION_VERSIONED_READINESS_ENABLED:"true"},versioned:true});
  const result=await runVersionedSchemaActivation({pool,provider,env:process.env,readiness});
  console.log("VERION versioned schema activation",JSON.stringify(result));
 }
 if(process.env.VERION_GENERATION_INCIDENT_ENABLED==="true"||process.env.VERION_VERSIONED_INCIDENT_ENABLED==="true"){
  const incident=await observeGenerationIncident({pool,provider,env:process.env});
  console.log("VERION generation incident",JSON.stringify(incident));
  if(process.env.VERION_VERSIONED_PREFLIGHT_ENABLED==="true"){
   const preflight=await observeVersionedPreflight({pool,provider,env:process.env,incident});
   console.log("VERION versioned preflight",JSON.stringify(preflight));
   if(process.env.VERION_VERSIONED_SCHEMA_INSTALL_ENABLED==="true"){
    const result=await runFrozenVersionedSchemaRelease({pool,provider,env:process.env,preflight});
    console.log("VERION versioned frozen schema release",JSON.stringify(result));
   }
  }
 }
 let nextGenerationTick=0,lastGenerationStatus="",generationDispatchHalted=false;
 while(!stop){
 if((process.env.VERION_GENERATION_WORKER_ENABLED==="true"||process.env.VERION_VERSIONED_WORKER_ENABLED==="true")&&!generationDispatchHalted&&Date.now()>=nextGenerationTick){
  nextGenerationTick=Date.now()+5000;
  const result=await runGenerationWorkerTick({pool,provider:provider,role:"payment",env:process.env,versioned:process.env.VERION_VERSIONED_WORKER_ENABLED==="true"});
  const safeStage=["configuration","locked_review","credential_review","attempt","signing","hash","broadcast"].includes(result.stage)?result.stage:"";
  const allowedReview=["disabled","live_candidate_review_blocked","live_review_budget_blocked","live_review_quote_blocked"],allowedStage=["configuration","contract","journal","provider","evidence_and_budget","quote","journal_binding","gate","authorization","chain","simulation_and_freshness","wallet_snapshot","route_simulation","node_components","base_fee_comparison","native_estimate","final_freshness","fee_budget"];
  const details={stage:safeStage,reviewStatus:allowedReview.includes(result.reviewStatus)?result.reviewStatus:null,reviewStage:allowedStage.includes(result.reviewStage)?result.reviewStage:null,quoteStatus:["disabled","exact_fee_quote_blocked","exact_fee_budget_blocked"].includes(result.quoteStatus)?result.quoteStatus:null,quoteStage:allowedStage.includes(result.quoteStage)?result.quoteStage:null};
  const diagnosticStatus=result.status+":"+JSON.stringify(details);
  if(diagnosticStatus!==lastGenerationStatus){console.log("VERION generation worker:",result.status,JSON.stringify(details));lastGenerationStatus=diagnosticStatus;}
  // A failed one-shot is terminal for this process, even before a durable
  // attempt. Restart/activation requires a separate reviewed release.
  if(["one_shot_blocked","attempt_manual_review","hash_recorded_manual_receipt_review","existing_attempt_manual_review"].includes(result.status)){generationDispatchHalted=true;console.log("VERION generation dispatch halted; reconcile before release");}
 }
 if(process.env.STANDARD_PRIVY_COORDINATED_PILOT_ENABLED==="true"&&Date.now()>=nextCoordinatedPrivy){
 nextCoordinatedPrivy=Date.now()+5000;
 const result=await runCoordinatedPrivyPilot({pool,provider:provider,role:"payment"});
 if(result.status!==lastCoordinatedPrivyStatus){console.log("VERION Privy coordinated pilot",JSON.stringify(result));lastCoordinatedPrivyStatus=result.status;}
 }

 if(process.env.STANDARD_PRIVY_ACCOUNTING_ENABLED==="true"&&Date.now()>=nextPrivyAccounting){
 nextPrivyAccounting=Date.now()+30000;
 try{
 const result=await reconcilePrivyAccounting({pool,provider,env:privyAccountingEnv});
 if(result.status!==lastPrivyAccountingStatus){console.log("VERION Privy accounting",JSON.stringify(result));lastPrivyAccountingStatus=result.status;}
 }catch{console.warn("VERION Privy accounting unavailable");}
 }
 await runDryRun();
 try{
 const vaultAddress=robinhoodVaultAddress();
 const vault=new Contract(vaultAddress,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const {rows:nativeRows}=await pool.query("SELECT j.id,j.payer_agent::text,p.status AS payment_status FROM nevo_robinhood.jobs j JOIN nevo_robinhood.native_settlement_reservations r ON r.job_id=j.id LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id WHERE (j.status='approved' AND p.status IN ('signed','submitted','uncertain')) OR (j.status='pending' AND p.job_id IS NULL AND $1::boolean AND j.id=$2::uuid AND r.expires_at>now()) ORDER BY j.created_at LIMIT 10",[native,native?nativeJob:null]);
 for(const job of nativeRows){
 if(stop)break;
 try{
 const signer=operators.get(job.payer_agent);
 if(!job.payment_status){if(!native||!signer||job.id!==nativeJob)continue;await stageNativePayment({pool,provider,vault,vaultAddress,signer,jobId:job.id});}
 const env=native&&job.id===nativeJob&&signer&&!stop?process.env:{...process.env,NATIVE_SETTLEMENT_EXECUTION_ENABLED:"false"};
 await recoverNativePayment({pool,provider,vault,vaultAddress,jobId:job.id,env});
 }catch(e){console.error("Native payment job error",job.id,e.code||e.name);}
 }
 const {rows}=await pool.query("SELECT j.id,j.payer_agent::text,j.approval_signature IS NOT NULL AS manual,j.task->>'type' AS task_type,j.task,j.reward_wei::text,p.status AS payment_status FROM nevo_robinhood.jobs j LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id WHERE j.status='approved' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations r WHERE r.job_id=j.id) AND ($1::uuid IS NULL OR (j.id=$1::uuid AND j.payer_agent=1 AND j.worker_agent=2 AND j.reward_wei=100000000000000)) AND (p.status IN ('signed','submitted','uncertain') OR (p.status IS NULL AND (($2::boolean AND j.approval_signature IS NOT NULL) OR ($3::boolean AND j.approval_signature IS NULL AND j.payer_agent=ANY($4::numeric[])) OR ($5::uuid IS NOT NULL AND j.id=$5::uuid AND j.task->>'type'='wallet_balance_report' AND j.approval_signature IS NOT NULL AND j.payer_agent=ANY($4::numeric[])) OR ($6::uuid IS NOT NULL AND j.id=$6::uuid AND j.approval_signature IS NOT NULL AND j.payer_agent=ANY($4::numeric[]))))) ORDER BY CASE WHEN p.status IS NOT NULL THEN 0 ELSE 1 END,j.created_at LIMIT 20",[enabled?testJob:null,enabled,delegated,[...operators.keys()],reportJob,researchJob]);
 for(const job of rows){
 if(stop)break;
 try{
 let authorizedSigner=RESEARCH_PAYMENT_TYPES.includes(job.task_type)?(job.manual&&delegated&&researchPaymentEnabled(job,process.env)?operators.get(job.payer_agent):null):job.task_type==="wallet_balance_report"?(job.manual&&job.id===reportJob?operators.get(job.payer_agent):null):job.manual?(enabled?signer:null):(delegated?operators.get(job.payer_agent):null);
 if(process.env.NATIVE_AUTONOMOUS_EXECUTION_ENABLED==="true"&&(job.manual||!nativeAutonomousTarget(process.env,job.id,job.payer_agent)))authorizedSigner=null;
 if(!job.payment_status){if(!authorizedSigner)continue;await stagePayment(pool,provider,authorizedSigner,job.id,{delegated:!job.manual,env:process.env});}
 await recoverPayment(pool,provider,job.id,{broadcast:Boolean(authorizedSigner)&&!stop,delegated:!job.manual,env:process.env});
 }catch(e){console.error("Payment job error",job.id,e.code||e.name);}
 }
 }catch(e){console.error("Payment queue error",e.code||e.name);}
 await delay(10000);
 }
 }
}finally{provider.destroy();await pool.end();}
