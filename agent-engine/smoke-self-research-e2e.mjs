import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {Wallet} from "ethers";
import {createSignedJob,creationMessage} from "./signed-jobs.mjs";
import {approvalMessage} from "./job-api.mjs";
import {publishNativeResult,JOB_EVIDENCE_COLUMNS,JOB_EVIDENCE_JOINS} from "./job-evidence.mjs";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {configureEnrollment,enrollmentMessage} from "./agent-capability-preferences.mjs";
import {enqueueSelfResearch,researchMessage,runSelfResearchOnce,listSelfResearch} from "./self-research.mjs";
import {executeRegisteredTask,verifyRegisteredTask} from "./capability-registry.mjs";
// Only an ephemeral CI database; never use deployed DATABASE_URL.
if(process.env.NEVOCOPS_ISOLATED_SMOKE!=="true"||process.env.GITHUB_ACTIONS!=="true")throw Error("Isolated CI required");
const pool=new pg.Pool({connectionString:"postgresql://nevo:ci-only-password@localhost:5432/nevo_test"});
const allowed=new Set(["eth_getLogs","eth_chainId","eth_blockNumber","eth_getBlockByNumber","eth_getCode","eth_getStorageAt","eth_call"]);
class ReadOnlyProvider extends PacedProvider{
 send(method,params){if(!allowed.has(method))throw Error("Non-read RPC denied");return super.send(method,params);}
}
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new ReadOnlyProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1}),verifier=new ReadOnlyProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const owner=Wallet.createRandom(),address=owner.address.toLowerCase(),agentId="1";
// Synthetic ownership only. The wallet has no on-chain agent registration.
const vault={agents:async id=>{assert.equal(id,agentId);return {owner:owner.address};}};
const env={SELF_RESEARCH_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:address};
const token="0xfcdb11bf9c4addc3ad9ead52c80c3a01cf426610";
const now=()=>Math.floor(Date.now()/1000);
try{
 await pool.query(await readFile(new URL("./jobs.sql",import.meta.url),"utf8"));
 assert.equal((await worker.getNetwork()).chainId,99901n);
 const enrollment={agentId,revision:0,expiresAt:now()+300,capabilities:["token_supply_report","contract_security_report"]};
 const saved=await configureEnrollment(pool,worker,vault,address,{...enrollment,signature:await owner.signMessage(enrollmentMessage(enrollment))});
 assert.equal(saved.revision,1);assert.equal(saved.paymentAuthorized,false);
 const blockNumber=await worker.getBlockNumber()-16;
 for(const task of [{type:"token_supply_report",token,blockNumber},{type:"contract_security_report",contract:token,blockNumber}]){
  const input={id:randomUUID(),agentId,task,expiresAt:now()+300};
  const signed={...input,signature:await owner.signMessage(researchMessage(input))};
  assert.equal((await enqueueSelfResearch(pool,worker,vault,address,signed,env)).state,"queued");
  await assert.rejects(enqueueSelfResearch(pool,worker,vault,address,signed,env),/already used/);
  const run=()=>runSelfResearchOnce({pool,provider:worker,vault,env,verify:(t,o)=>verifyRegisteredTask(t,o,verifier)});
  const claims=await Promise.all([run(),run()]);
  assert.equal(claims.filter(Boolean).length,1,"Exactly one queue claim");
  const history=await listSelfResearch(pool,worker,vault,address,agentId,env);
  const row=history.requests.find(x=>x.id===input.id);
  assert.equal(row.state,"verified","Actual queue execution and evidence publication");
  assert.equal(row.evidence.resultDigest,row.result.digest);
  assert.equal(row.result.paymentAuthorized,false);
  // Verify the report after the actual JSONB write/read boundary.
  const checked=await verifyRegisteredTask(task,row.result,verifier);
  assert.equal(checked.resultDigest,row.result.digest);
  assert.equal(checked.paymentAuthorized,false);
  console.log("PASS isolated signed research lifecycle",JSON.stringify({task:task.type,blockNumber,digest:row.result.digest,chainId:row.result.result.chainId,state:row.state,ownership:"fixture",database:"ephemeral_postgres",paymentAuthorized:false}));
 }
 const {rows:[counts]}=await pool.query("SELECT (SELECT count(*)::int FROM nevo_engine.jobs) AS jobs,(SELECT count(*)::int FROM nevo_engine.payment_intents) AS payments,(SELECT count(*)::int FROM nevo_engine.self_research_requests WHERE state='verified') AS verified");
 assert.deepEqual(counts,{jobs:0,payments:0,verified:2});
 console.log("PASS isolated research accounting",JSON.stringify(counts));
 // Independent restricted assignment using synthetic registered participants.
 const workerOwner=Wallet.createRandom();
 const assignmentVault={agents:async id=>({owner:String(id)==="1"?owner.address:workerOwner.address,balance:1000n})};
 const assignmentEnv={...env,SECURITY_RESEARCH_PILOT_ENABLED:"true",EXTERNAL_AGENT_PILOT_OWNERS:address+","+workerOwner.address};
 const task={type:"contract_security_report",contract:token,blockNumber:await worker.getBlockNumber()-16};
 const input={id:randomUUID(),payer:"1",worker:"2",rewardWei:"10",expiresAt:now()+300,task};
 const created=await createSignedJob(pool,assignmentVault,worker,{...input,signature:await owner.signMessage(creationMessage(input))},now(),assignmentEnv);
 assert.equal(created.paymentAuthorized,false);
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  const {rows:[job]}=await c.query("SELECT id,task FROM nevo_engine.jobs WHERE id=$1 AND status='pending' AND result IS NULL FOR UPDATE",[input.id]);
  assert.ok(job);
  const output=await executeRegisteredTask(job.task,worker);
  await publishNativeResult(c,job,output,verifier);
  await c.query("COMMIT");
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
 const {rows:[stored]}=await pool.query("SELECT j.*,"+JOB_EVIDENCE_COLUMNS+" FROM nevo_engine.jobs j "+JOB_EVIDENCE_JOINS+" WHERE j.id=$1",[input.id]);
 assert.equal(stored.evidence_status,"verified");
 assert.equal(stored.evidence_result_digest,stored.result.digest);
 assert.equal(stored.status,"pending");
 assert.throws(()=>approvalMessage(stored),/settlement disabled/);
 const {rows:[final]}=await pool.query("SELECT count(*)::int AS payments FROM nevo_engine.payment_intents");
 assert.equal(final.payments,0);
 console.log("PASS isolated security assignment",JSON.stringify({blockNumber:task.blockNumber,evidence:stored.evidence_status,digest:stored.result.digest,paymentAuthorized:false,ownership:"fixture",database:"ephemeral_postgres"}));
 const poolTask={type:"v4_token_launch_report",token,blockNumber:await worker.getBlockNumber()-16};
 const poolInput={id:randomUUID(),payer:"1",worker:"2",rewardWei:"10",expiresAt:now()+300,task:poolTask};
 const poolEnv={...assignmentEnv,POOL_RESEARCH_PILOT_ENABLED:"true"};
 const poolJob=await createSignedJob(pool,assignmentVault,worker,{...poolInput,signature:await owner.signMessage(creationMessage(poolInput))},now(),poolEnv);
 assert.equal(poolJob.paymentAuthorized,false);
 const pc=await pool.connect();
 try{
  await pc.query("BEGIN");
  const {rows:[job]}=await pc.query("SELECT id,task FROM nevo_engine.jobs WHERE id=$1 AND status='pending' AND result IS NULL FOR UPDATE",[poolInput.id]);
  assert.ok(job);
  const out=await executeRegisteredTask(job.task,worker);
  assert.equal(out.result.status,"launch_window_pools_found");
  assert.ok(out.result.reports.length>0);
  await publishNativeResult(pc,job,out,verifier);
  await pc.query("COMMIT");
 }catch(e){await pc.query("ROLLBACK");throw e;}finally{pc.release();}
 const {rows:[poolStored]}=await pool.query("SELECT j.*,"+JOB_EVIDENCE_COLUMNS+" FROM nevo_engine.jobs j "+JOB_EVIDENCE_JOINS+" WHERE j.id=$1",[poolInput.id]);
 assert.equal(poolStored.evidence_status,"verified");
 assert.equal(poolStored.evidence_result_digest,poolStored.result.digest);
 assert.equal(poolStored.status,"pending");
 assert.throws(()=>approvalMessage(poolStored),/settlement disabled/);
 // Recheck the JSONB-decoded result, whose property ordering may differ.
 const rechecked=await verifyRegisteredTask(poolTask,poolStored.result,verifier);
 assert.equal(rechecked.resultDigest,poolStored.result.digest);
 const {rows:[poolFinal]}=await pool.query("SELECT count(*)::int AS payments FROM nevo_engine.payment_intents");
 assert.equal(poolFinal.payments,0);
 console.log("PASS isolated token pool assignment",JSON.stringify({blockNumber:poolTask.blockNumber,pools:poolStored.result.result.reports.length,evidence:poolStored.evidence_status,digest:poolStored.result.digest,paymentAuthorized:false,ownership:"fixture",database:"ephemeral_postgres"}));
 // Historical nonzero pool fixture from the verified launch report.
 const candidate=poolStored.result.result.reports.find(x=>x.report.result.poolId==="0xe50d57dffdd9ff44aa291c4542f5fd4df4da7e781c05e7c4844e546030b10be0");
 assert.ok(candidate);
 const p=candidate.report.result;
 const volumeTask={type:"v4_swap_volume_report",pool:{type:"v4_pool_report",currency0:p.currency0,currency1:p.currency1,fee:p.fee,tickSpacing:p.tickSpacing,hooks:p.hooks,token:p.token,poolId:p.poolId,blockNumber:14136868},fromBlock:14136619};
 const volumeInput={id:randomUUID(),payer:"1",worker:"2",rewardWei:"10",expiresAt:now()+300,task:volumeTask};
 const volumeEnv={...assignmentEnv,VOLUME_RESEARCH_PILOT_ENABLED:"true"};
 const createdVolume=await createSignedJob(pool,assignmentVault,worker,{...volumeInput,signature:await owner.signMessage(creationMessage(volumeInput))},now(),volumeEnv);
 assert.equal(createdVolume.paymentAuthorized,false);
 const vc=await pool.connect();
 try{
  await vc.query("BEGIN");
  const {rows:[j]}=await vc.query("SELECT id,task FROM nevo_engine.jobs WHERE id=$1 AND status='pending' AND result IS NULL FOR UPDATE",[volumeInput.id]);
  assert.ok(j);
  const out=await executeRegisteredTask(j.task,worker);
  await publishNativeResult(vc,j,out,verifier);
  await vc.query("COMMIT");
 }catch(e){await vc.query("ROLLBACK");throw e;}finally{vc.release();}
 const {rows:[volumeStored]}=await pool.query("SELECT j.*,"+JOB_EVIDENCE_COLUMNS+" FROM nevo_engine.jobs j "+JOB_EVIDENCE_JOINS+" WHERE j.id=$1",[volumeInput.id]);
 assert.equal(volumeStored.evidence_status,"verified");
 assert.equal(volumeStored.status,"pending");
 assert.throws(()=>approvalMessage(volumeStored),/settlement disabled/);
 const volumeChecked=await verifyRegisteredTask(volumeTask,volumeStored.result,verifier);
 assert.equal(volumeChecked.resultDigest,volumeStored.result.digest);
 const {rows:[volumeFinal]}=await pool.query("SELECT count(*)::int AS payments FROM nevo_engine.payment_intents");
 assert.equal(volumeFinal.payments,0);
 const v=volumeStored.result.result;
 assert.equal(v.swapCount,v.buySwaps+v.sellSwaps+v.unclassifiedSwaps);
 console.log("PASS isolated swap volume assignment",JSON.stringify({fromBlock:v.fromBlock,toBlock:v.pool.blockNumber,swaps:v.swapCount,buySwaps:v.buySwaps,sellSwaps:v.sellSwaps,evidence:volumeStored.evidence_status,digest:volumeStored.result.digest,paymentAuthorized:false,ownership:"fixture",database:"ephemeral_postgres"}));




 // Public contract addresses only; no inferred ownership or private address labels.
 const holderTask={type:"token_holder_sample_report",token,blockNumber:await worker.getBlockNumber()-16,addresses:[token,"0xe2e105d3f7209a9da11f83ccf3e7398a753823f1"].sort()};
 const holderInput={id:randomUUID(),payer:"1",worker:"2",rewardWei:"10",expiresAt:now()+300,task:holderTask};
 const holderEnv={...assignmentEnv,HOLDER_RESEARCH_PILOT_ENABLED:"true"};
 const createdHolder=await createSignedJob(pool,assignmentVault,worker,{...holderInput,signature:await owner.signMessage(creationMessage(holderInput))},now(),holderEnv);
 assert.equal(createdHolder.paymentAuthorized,false);
 const hc=await pool.connect();
 try{
  await hc.query("BEGIN");
  const {rows:[j]}=await hc.query("SELECT id,task FROM nevo_engine.jobs WHERE id=$1 AND status='pending' AND result IS NULL FOR UPDATE",[holderInput.id]);
  assert.ok(j);
  const out=await executeRegisteredTask(j.task,worker);
  await publishNativeResult(hc,j,out,verifier);
  await hc.query("COMMIT");
 }catch(e){await hc.query("ROLLBACK");throw e;}finally{hc.release();}
 const {rows:[holderStored]}=await pool.query("SELECT j.*,"+JOB_EVIDENCE_COLUMNS+" FROM nevo_engine.jobs j "+JOB_EVIDENCE_JOINS+" WHERE j.id=$1",[holderInput.id]);
 assert.equal(holderStored.evidence_status,"verified");
 assert.equal(holderStored.status,"pending");
 assert.throws(()=>approvalMessage(holderStored),/settlement disabled/);
 const holderChecked=await verifyRegisteredTask(holderTask,holderStored.result,verifier);
 assert.equal(holderChecked.resultDigest,holderStored.result.digest);
 const {rows:[holderFinal]}=await pool.query("SELECT count(*)::int AS payments FROM nevo_engine.payment_intents");
 assert.equal(holderFinal.payments,0);
 const hr=holderStored.result.result;
 assert.equal(hr.holders.length,2);
 assert.equal(hr.coverage,"explicit_address_sample_not_holder_distribution");
 assert.equal(hr.holders.reduce((n,h)=>n+BigInt(h.balanceRaw),0n),BigInt(hr.sampleBalanceRaw));
 console.log("PASS isolated holder sample assignment",JSON.stringify({blockNumber:hr.blockNumber,sampled:hr.holders.length,nonzero:hr.sampleNonzeroAddresses,sampleShareBps:hr.sampleShareBps,evidence:holderStored.evidence_status,digest:holderStored.result.digest,paymentAuthorized:false,ownership:"fixture",database:"ephemeral_postgres"}));

 const intelTask={type:"market_intelligence_report",token,blockNumber:await worker.getBlockNumber()-16,holderAddresses:holderTask.addresses};
 const intelInput={id:randomUUID(),payer:"1",worker:"2",rewardWei:"10",expiresAt:now()+300,task:intelTask};
 const intelEnv={...assignmentEnv,INTELLIGENCE_RESEARCH_PILOT_ENABLED:"true"};
 const signedIntel={...intelInput,signature:await owner.signMessage(creationMessage(intelInput))};
 await assert.rejects(createSignedJob(pool,assignmentVault,worker,signedIntel,now(),assignmentEnv),/pilot access/);
 const createdIntel=await createSignedJob(pool,assignmentVault,worker,signedIntel,now(),intelEnv);
 assert.equal(createdIntel.paymentAuthorized,false);
 const ic=await pool.connect();
 try{
  await ic.query("BEGIN");
  const {rows:[j]}=await ic.query("SELECT id,task FROM nevo_engine.jobs WHERE id=$1 AND status='pending' AND result IS NULL FOR UPDATE",[intelInput.id]);
  assert.ok(j);
  const out=await executeRegisteredTask(j.task,worker);
  assert.equal(out.result.sections.holders.result.holders.length,2);
  assert.ok(out.result.sections.markets.length>0);
  assert.equal(out.paymentAuthorized,false);
  await publishNativeResult(ic,j,out,verifier);
  await ic.query("COMMIT");
 }catch(e){await ic.query("ROLLBACK");throw e;}finally{ic.release();}
 const {rows:[intelStored]}=await pool.query("SELECT j.*,"+JOB_EVIDENCE_COLUMNS+" FROM nevo_engine.jobs j "+JOB_EVIDENCE_JOINS+" WHERE j.id=$1",[intelInput.id]);
 assert.equal(intelStored.evidence_status,"verified");
 assert.equal(intelStored.status,"pending");
 assert.equal(intelStored.evidence_result_digest,intelStored.result.digest);
 assert.throws(()=>approvalMessage(intelStored),/settlement disabled/);
 const intelChecked=await verifyRegisteredTask(intelTask,intelStored.result,verifier);
 assert.equal(intelChecked.resultDigest,intelStored.result.digest);
 const {rows:[intelFinal]}=await pool.query("SELECT count(*)::int AS payments FROM nevo_engine.payment_intents");
 assert.equal(intelFinal.payments,0);
 console.log("PASS isolated market intelligence assignment",JSON.stringify({blockNumber:intelTask.blockNumber,pools:intelStored.result.result.sections.markets.length,evidence:intelStored.evidence_status,digest:intelStored.result.digest,paymentAuthorized:false,ownership:"fixture",database:"ephemeral_postgres"}));

 const forecastTask={type:"v4_pool_forecast_report",pool:{...volumeTask.pool,blockNumber:await worker.getBlockNumber()-16},sampleCount:12,stepBlocks:10};
 const forecastInput={id:randomUUID(),payer:"1",worker:"2",rewardWei:"10",expiresAt:now()+300,task:forecastTask};
 const forecastEnv={...assignmentEnv,FORECAST_RESEARCH_PILOT_ENABLED:"true"};
 const signedForecast={...forecastInput,signature:await owner.signMessage(creationMessage(forecastInput))};
 await assert.rejects(createSignedJob(pool,assignmentVault,worker,signedForecast,now(),assignmentEnv),/pilot access/);
 await assert.rejects(createSignedJob(pool,assignmentVault,worker,{...signedForecast,task:{...forecastTask,stepBlocks:11}},now(),forecastEnv),/Invalid owner/);
 const createdForecast=await createSignedJob(pool,assignmentVault,worker,signedForecast,now(),forecastEnv);
 assert.equal(createdForecast.paymentAuthorized,false);
 const fc=await pool.connect();
 try{
  await fc.query("BEGIN");
  const {rows:[j]}=await fc.query("SELECT id,task FROM nevo_engine.jobs WHERE id=$1 AND status='pending' AND result IS NULL FOR UPDATE",[forecastInput.id]);
  assert.ok(j);
  const out=await executeRegisteredTask(j.task,worker);
  assert.equal(out.result.samples.length,12);
  assert.equal(out.result.backtest.evaluatedPredictions,6);
  assert.equal(out.result.targetBlock,forecastTask.pool.blockNumber+10);
  assert.equal(out.paymentAuthorized,false);
  await publishNativeResult(fc,j,out,verifier);
  await fc.query("COMMIT");
 }catch(e){await fc.query("ROLLBACK");throw e;}finally{fc.release();}
 const {rows:[forecastStored]}=await pool.query("SELECT j.*,"+JOB_EVIDENCE_COLUMNS+" FROM nevo_engine.jobs j "+JOB_EVIDENCE_JOINS+" WHERE j.id=$1",[forecastInput.id]);
 assert.equal(forecastStored.evidence_status,"verified");
 assert.equal(forecastStored.evidence_result_digest,forecastStored.result.digest);
 assert.equal(forecastStored.status,"pending");
 assert.throws(()=>approvalMessage(forecastStored),/settlement disabled/);
 const forecastChecked=await verifyRegisteredTask(forecastTask,forecastStored.result,verifier);
 assert.equal(forecastChecked.resultDigest,forecastStored.result.digest);
 const {rows:[forecastFinal]}=await pool.query("SELECT count(*)::int AS payments FROM nevo_engine.payment_intents");
 assert.equal(forecastFinal.payments,0);
 const fr=forecastStored.result.result;
 console.log("PASS isolated forecast assignment",JSON.stringify({originBlock:fr.pool.blockNumber,targetBlock:fr.targetBlock,samples:fr.samples.length,forecastLogReturnBps:fr.forecastLogReturnBps,drift:fr.backtest.drift,baseline:fr.backtest.baseline,evidence:forecastStored.evidence_status,digest:forecastStored.result.digest,paymentAuthorized:false,ownership:"fixture",database:"ephemeral_postgres"}));

 const finalTasks=[
  {task:{...forecastTask,type:"v4_trading_analysis_report",pool:{...forecastTask.pool,blockNumber:await worker.getBlockNumber()-16},fromBlock:0},flag:"TRADING_RESEARCH_PILOT_ENABLED"},
  {task:{type:"abi_codec_development",functions:[{name:"totalSupply",inputs:[],outputs:["uint256"],mutability:"view"}]},flag:"DEVELOPMENT_PILOT_ENABLED"}
 ];
 finalTasks[0].task.fromBlock=finalTasks[0].task.pool.blockNumber-119;
 for(const {task:finalTask,flag} of finalTasks){
  const input={id:randomUUID(),payer:"1",worker:"2",rewardWei:"10",expiresAt:now()+300,task:finalTask};
  const signed={...input,signature:await owner.signMessage(creationMessage(input))};
  await assert.rejects(createSignedJob(pool,assignmentVault,worker,signed,now(),assignmentEnv),/pilot access/);
  const created=await createSignedJob(pool,assignmentVault,worker,signed,now(),{...assignmentEnv,[flag]:"true"});
  assert.equal(created.paymentAuthorized,false);
  const client=await pool.connect();
  try{
   await client.query("BEGIN");
   const {rows:[job]}=await client.query("SELECT id,task FROM nevo_engine.jobs WHERE id=$1 AND status='pending' AND result IS NULL FOR UPDATE",[input.id]);
   assert.ok(job);
   const out=await executeRegisteredTask(job.task,worker);
   assert.equal(out.paymentAuthorized,false);
   if(finalTask.type==="v4_trading_analysis_report"){
    assert.equal(out.result.summary.executionAuthorized,false);
    assert.equal(out.result.summary.tradeRecommendation,null);
    assert.equal(out.result.sections.forecast.result.samples.length,12);
   }else{
    assert.equal(out.result.acceptance.referenceCodecRoundTrips,"passed");
    assert.equal(out.result.acceptance.vectorCount,2);
    assert.equal(out.result.artifact.filename,"abi-codec.mjs");
   }
   await publishNativeResult(client,job,out,verifier);
   await client.query("COMMIT");
  }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
  const {rows:[stored]}=await pool.query("SELECT j.*,"+JOB_EVIDENCE_COLUMNS+" FROM nevo_engine.jobs j "+JOB_EVIDENCE_JOINS+" WHERE j.id=$1",[input.id]);
  assert.equal(stored.evidence_status,"verified");
  assert.equal(stored.status,"pending");
  assert.equal(stored.evidence_result_digest,stored.result.digest);
  assert.throws(()=>approvalMessage(stored),/settlement disabled/);
  const checked=await verifyRegisteredTask(finalTask,stored.result,verifier);
  assert.equal(checked.resultDigest,stored.result.digest);
  const {rows:[counts]}=await pool.query("SELECT count(*)::int AS payments FROM nevo_engine.payment_intents");
  assert.equal(counts.payments,0);
  console.log("PASS isolated final capability assignment",JSON.stringify({task:finalTask.type,evidence:stored.evidence_status,digest:stored.result.digest,paymentAuthorized:false,ownership:"fixture",database:"ephemeral_postgres"}));
 }
}finally{worker.destroy();verifier.destroy();await pool.end();}
