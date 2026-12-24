import {observeGenerationReadiness} from "./protocol-fee-generation-readiness.mjs";
import {runGenerationWorkerTick} from "./protocol-fee-generation-worker.mjs";
import {reworkUnpayableChainSnapshot} from "./chain-snapshot-rework.mjs";
import {runCoordinatedPrivyPilot,reviewPrivyPilotBudget} from "./standard-privy-coordinated-pilot.mjs";
import {inspectPrivyWorkerConfig} from "./standard-privy-worker-config-audit.mjs";
import {issuePrivyWorkerHandoff} from "./standard-privy-handoff.mjs";
import {auditRouterPilot} from "./router-pilot-readiness.mjs";
import {assertRouterServiceRole} from "./router-queue-config.mjs";
import {runRouterRuntimeTick} from "./router-runtime-pilot.mjs";
import {runNativeMarketOnce} from "./native-market-automation.mjs";
import {runAssignmentOnce} from "./assignment-trial.mjs";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {assertFinalPilotParticipants} from "./final-capability-pilots.mjs";
import {assertForecastParticipants,forecastTaskLines} from "./forecast-research-pilot.mjs";
import {assertIntelligenceParticipants,intelligenceTaskLines} from "./intelligence-research-pilot.mjs";
import {assertHolderParticipants,holderTaskLines} from "./holder-research-pilot.mjs";
import {assertVolumeParticipants,volumeTaskLines} from "./volume-research-pilot.mjs";
import {assertPoolResearchParticipants} from "./pool-research-pilot.mjs";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {QueueReadProvider,readFailureCategory,createReadTick} from "./queue-read-rpc.mjs";
import {assertSecurityParticipants} from "./security-research-pilot.mjs";
import {publishNativeResult} from "./job-evidence.mjs";
import {runSelfResearchOnce} from "./self-research.mjs";
import {nativeQueueTypes,isNativeQueueEnabled} from "./capability-registry.mjs";
import {assertTokenResearchParticipants} from "./token-research-pilot.mjs";
import {assertPilotParticipants} from "./wallet-report-pilot.mjs";
import {runSettlementApprovals} from "./settlement-approval.mjs";
import {runHostedTick} from "./hosted-runner.mjs";
import {runAutonomousReviews} from "./autonomous-review.mjs";
import {recoverStaleInference} from "./inference-recovery.mjs";
import {runRuntimeBatch} from "./runtime.mjs";
import {discoverOpportunities} from "./opportunity-discovery.mjs";
import {runBackgroundDiscovery} from "./background-job-discovery.mjs";
import pg from "pg";
import {scheduleOnce} from "./scheduler.mjs";
import { JsonRpcProvider,Contract,Wallet } from "ethers";
import { executeJob } from "./worker.mjs";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
if (!process.env.ROBINHOOD_DATABASE_URL) throw Error("Dedicated DATABASE_URL required");
const pool = new pg.Pool({connectionString:process.env.ROBINHOOD_DATABASE_URL, max:2, connectionTimeoutMillis:10000});
const rpc = new JsonRpcProvider(robinhoodRpcUrl(),undefined,{batchMaxCount:1});
const readRpc=new QueueReadProvider(robinhoodRpcUrl());
const observationTick=createReadTick(60000),marketTick=createReadTick(30000);
const advisoryEnabled=process.env.ADVISORY_SCHEDULER_ENABLED==="true";
const vault=new Contract(robinhoodVaultAddress(),["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],rpc);
const readVault=new Contract(robinhoodVaultAddress(),["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],readRpc);
let lastSlot=-1, discoverySlot=-1;
const backgroundDiscoveryTick=createReadTick(60000);let backgroundDiscoveryCursor="0";
let recoverySlot=-1, reviewSlot=-1;
let hostedSlot=-1, payerHostedSlot=-1, settlementSlot=-1;
let stopping=false;
let routerSlot=-1,routerCursor;
let routerIssuer;
assertRouterServiceRole(process.env,"verifier");
if(process.env.ROUTER_RUNTIME_ENABLED==="true"){
 const env=process.env;
 if(env.ROUTER_ISSUER_WORKER_ENABLED==="true"){
  if(!/^0x[0-9a-fA-F]{64}$/.test(env.ROUTER_VERIFIER_PRIVATE_KEY||""))throw Error("Dedicated verifier key required");
  routerIssuer=new Wallet(env.ROUTER_VERIFIER_PRIVATE_KEY);
  if(routerIssuer.address.toLowerCase()!==env.ROUTER_VERIFIER_ADDRESS?.toLowerCase())throw Error("Verifier key mismatch");
 }

}
for(const signal of ["SIGINT","SIGTERM"]) process.on(signal,()=>{stopping=true;});
async function runOne(type="chain_snapshot"){
 if(!isNativeQueueEnabled(type,process.env))return false;
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const {rows}=await client.query("SELECT j.id,j.task,j.payer_agent,j.worker_agent,j.created_at FROM nevo_robinhood.jobs j WHERE j.status='pending' AND j.result IS NULL AND j.task->>'type'=$1 AND NOT EXISTS (SELECT 1 FROM nevo_robinhood.external_agent_connections c WHERE c.agent_id=j.worker_agent) AND NOT EXISTS (SELECT 1 FROM nevo_robinhood.external_job_proposals p WHERE p.job_id=j.id) ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED",[type]);
  if(!rows.length){await client.query("COMMIT");return false;}
  const job=rows[0];
  if(type==="wallet_balance_report"){const [payer,worker]=await Promise.all([vault.agents(job.payer_agent),vault.agents(job.worker_agent)]);assertPilotParticipants(payer,worker,process.env);}
  if(type==="token_supply_report"){const [payer,worker]=await Promise.all([vault.agents(job.payer_agent),vault.agents(job.worker_agent)]);assertTokenResearchParticipants(payer,worker,process.env);}
  if(type==="contract_security_report"){const [payer,worker]=await Promise.all([vault.agents(job.payer_agent),vault.agents(job.worker_agent)]);assertSecurityParticipants(payer,worker,process.env);}
  if(type==="v4_token_launch_report"||type==="v4_swap_volume_report"||type==="token_holder_sample_report"||type==="market_intelligence_report"||type==="v4_pool_forecast_report"||type==="v4_trading_analysis_report"){
   const [payer,worker]=await Promise.all([vault.agents(job.payer_agent),vault.agents(job.worker_agent)]);
   if(type==="v4_swap_volume_report"){assertVolumeParticipants(payer,worker,process.env);volumeTaskLines(job.task);}else if(type==="token_holder_sample_report"){assertHolderParticipants(payer,worker,process.env);holderTaskLines(job.task);}else if(type==="market_intelligence_report"){assertIntelligenceParticipants(payer,worker,process.env);intelligenceTaskLines(job.task);}else if(type==="v4_pool_forecast_report"){assertForecastParticipants(payer,worker,process.env);forecastTaskLines(job.task);}else if(type==="v4_trading_analysis_report")assertFinalPilotParticipants(job.task,payer,worker,process.env);else assertPoolResearchParticipants(payer,worker,process.env);
   const paced=new PacedProvider(robinhoodRpcUrl(),undefined,{cacheTimeout:-1,batchMaxCount:1});
   try{const output=await executeJob(job.task,paced);await publishNativeResult(client,job,output,paced);}finally{paced.destroy();}
  }else{
   if(type==="abi_codec_development"){const [payer,worker]=await Promise.all([vault.agents(job.payer_agent),vault.agents(job.worker_agent)]);assertFinalPilotParticipants(job.task,payer,worker,process.env);}
   const output=await executeJob(job.task,rpc);
   await publishNativeResult(client,job,output,rpc);
  }
  await client.query("COMMIT");
  return true;
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
try{
 await initializeRobinhoodSchema(pool);
 if(process.env.STANDARD_SNAPSHOT_REWORK_ENABLED==="true")console.log("VERION snapshot rework",JSON.stringify(await reworkUnpayableChainSnapshot({pool,provider:rpc})));
 if(process.env.STANDARD_PRIVY_WORKER_CONFIG_AUDIT_ENABLED==="true")console.log("VERION Privy worker config",JSON.stringify(inspectPrivyWorkerConfig(process.env,"verifier")));
 // One-shot exact-job voucher issuer. Never run as a periodic signing loop.
 if(process.env.STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED==="true"){
 const result=await issuePrivyWorkerHandoff({pool,provider:rpc});
 console.log("VERION Privy verifier handoff",JSON.stringify(result));
 }
 if(process.env.ROUTER_READINESS_AUDIT_ENABLED==="true")await auditRouterPilot({pool,provider:rpc,role:"verifier"});

 let nextCoordinatedPrivy=0,lastCoordinatedPrivyStatus="";
 
 if(process.env.VERION_GENERATION_READINESS_ENABLED==="true")console.log("VERION generation readiness",JSON.stringify(await observeGenerationReadiness({pool,provider:rpc,role:"verifier",env:process.env})));
 if(process.env.VERION_VERSIONED_READINESS_ENABLED==="true")console.log("VERION versioned readiness",JSON.stringify(await observeGenerationReadiness({pool,provider:rpc,role:"verifier",env:process.env,versioned:true})));
 let nextGenerationTick=0,lastGenerationStatus="";
 while(!stopping){
 if((process.env.VERION_GENERATION_WORKER_ENABLED==="true"||process.env.VERION_VERSIONED_WORKER_ENABLED==="true")&&Date.now()>=nextGenerationTick){
  nextGenerationTick=Date.now()+5000;
  const result=await runGenerationWorkerTick({pool,provider:rpc,role:"verifier",env:process.env,versioned:process.env.VERION_VERSIONED_WORKER_ENABLED==="true"});
  if(result.status!==lastGenerationStatus){console.log("VERION generation worker:",result.status);lastGenerationStatus=result.status;}
 }
 if(process.env.STANDARD_PRIVY_COORDINATED_PILOT_ENABLED==="true"&&Date.now()>=nextCoordinatedPrivy){
 nextCoordinatedPrivy=Date.now()+5000;
 const result=await runCoordinatedPrivyPilot({pool,provider:rpc,role:"verifier"});
 if(result.status!==lastCoordinatedPrivyStatus){console.log("VERION Privy coordinated pilot",JSON.stringify(result));lastCoordinatedPrivyStatus=result.status;}
 }

  if(process.env.ROUTER_RUNTIME_ENABLED==="true"&&Math.floor(Date.now()/15000)!==routerSlot){
   routerSlot=Math.floor(Date.now()/15000);
   try{
    const result=await runRouterRuntimeTick({pool,provider:rpc,issuer:routerIssuer,cursor:routerCursor});
    routerCursor=result.recovery?.nextCursor??routerCursor;
    console.log("Router runtime:",result.status,result.issuer?.status??"",result.relay?.status??"");
   }catch{console.error("Router runtime blocked; inspect exact-job configuration and on-chain state");}
  }
  const currentRecoverySlot=Math.floor(Date.now()/60000);
  if(currentRecoverySlot!==recoverySlot){
   recoverySlot=currentRecoverySlot;
   try{await recoverStaleInference(pool);}catch(e){console.error("Inference recovery failed",e.code||e.name);}
  }
  for(const type of nativeQueueTypes(process.env)){try{await runOne(type);}catch(e){console.error("Job processing failed",type,e.code||e.name);}}
  try{await marketTick(()=>runNativeMarketOnce({pool,provider:readRpc,vault:readVault}));}catch(e){console.error("Native market automation failed",readFailureCategory(e));}
  try{await runAssignmentOnce({pool,provider:rpc,vault});}catch(e){console.error("Assignment failed",e.code||e.name);}
  try{await runSelfResearchOnce({pool,provider:rpc,vault});}catch(e){console.error("Self research failed",e.code||e.name);}
  if(advisoryEnabled&&Math.floor(Date.now()/300000)!==lastSlot){
   lastSlot=Math.floor(Date.now()/300000);
   try{await scheduleOnce({pool,provider:rpc,vault,operator:process.env.ADVISORY_OPERATOR_ADDRESS,config:{profile:process.env.ADVISORY_PROFILE||"observer",payer:process.env.ADVISORY_PAYER,worker:process.env.ADVISORY_WORKER,rewardWei:process.env.ADVISORY_REWARD_WEI,costWei:process.env.ADVISORY_COST_WEI}});}catch(e){console.error("Advisory schedule failed",e.code||e.name);}
  }
  if(process.env.BID_DISCOVERY_ENABLED==="true"&&Math.floor(Date.now()/300000)!==discoverySlot){
 discoverySlot=Math.floor(Date.now()/300000);
 try{await discoverOpportunities({pool,provider:rpc,vault,worker:process.env.BID_DISCOVERY_WORKER,profile:process.env.BID_DISCOVERY_PROFILE||"observer",costWei:process.env.BID_DISCOVERY_COST_WEI});}catch(e){console.error("Bid discovery failed",e.code||e.name);}
 }
 if(process.env.BACKGROUND_JOB_DISCOVERY_ENABLED==="true"){try{const tick=await backgroundDiscoveryTick(()=>runBackgroundDiscovery({pool,provider:readRpc,vault:readVault,cursor:backgroundDiscoveryCursor}));if(tick.ran){backgroundDiscoveryCursor=tick.value.nextCursor;console.log("Background discovery:",JSON.stringify({scanned:tick.value.scanned,recorded:tick.value.recorded,failed:tick.value.failed}));}}catch(e){console.error("Background discovery failed",readFailureCategory(e));}}
 try{const tick=await observationTick(()=>runRuntimeBatch({pool,provider:readRpc,vault:readVault}));if(tick.ran&&tick.value>0)console.log("Runtime observations recorded:",tick.value);}catch(e){console.error("Runtime observation failed",readFailureCategory(e));}
 if(Math.floor(Date.now()/60000)!==reviewSlot){
 reviewSlot=Math.floor(Date.now()/60000);
 try{await runAutonomousReviews({pool,provider:rpc,vault});}catch(e){console.error("Autonomous evidence review failed",e.code||e.name);}
 }
 if(process.env.HOSTED_RUNNER_ENABLED==="true"&&Math.floor(Date.now()/60000)!==hostedSlot){
 hostedSlot=Math.floor(Date.now()/60000);
 try{const result=await runHostedTick({pool,provider:rpc});console.log("Hosted runner tick:",result.busy?"busy":result.submitted,"bid:",result.bid===true);}catch{console.error("Hosted runner tick failed; inspect authorization and checkpoint configuration");}
 }
 if(process.env.HOSTED_PAYER_ENABLED==="true"&&Math.floor(Date.now()/60000)!==payerHostedSlot){
 payerHostedSlot=Math.floor(Date.now()/60000);
 try{
 const id=process.env.HOSTED_PAYER_AGENT_ID;
 if(!id||id===process.env.EXTERNAL_RUNNER_AGENT_ID)throw Error("Separate payer required");
 const env={...process.env,HOSTED_RUNNER_ENABLED:"true",EXTERNAL_RUNNER_AGENT_ID:id,EXTERNAL_RUNNER_TOKEN:process.env.HOSTED_PAYER_TOKEN,EXTERNAL_RUNNER_EXPIRES_AT:process.env.HOSTED_PAYER_EXPIRES_AT,EXTERNAL_RUNNER_BIDDING_ENABLED:"false",EXTERNAL_RUNNER_MATCHING_ENABLED:"true"};
 const result=await runHostedTick({pool,provider:rpc,env});console.log("Hosted payer tick:",result.busy?"busy":result.submitted);
 }catch{console.error("Hosted payer tick failed; inspect payer authorization and checkpoint configuration");}
 }
 if(process.env.SETTLEMENT_AUTO_APPROVAL_ENABLED==="true"&&Math.floor(Date.now()/60000)!==settlementSlot){
 settlementSlot=Math.floor(Date.now()/60000);
 try{const count=await runSettlementApprovals({pool,provider:rpc,vault,env:process.env});console.log("Settlement approvals:",count);}catch(e){console.error("Settlement approval batch failed",e.code||e.name);}
 }
 await delay(5000);
 }
}finally{readRpc.destroy();rpc.destroy();await pool.end();}
