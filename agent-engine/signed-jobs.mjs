import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {finalPilotTaskLines,assertFinalPilotParticipants} from "./final-capability-pilots.mjs";
import {FORECAST_TASK} from "./v4-forecast-report.mjs";
import {assertForecastParticipants,forecastTaskLines} from "./forecast-research-pilot.mjs";
import {INTELLIGENCE_TASK} from "./market-intelligence-report.mjs";
import {assertIntelligenceParticipants,intelligenceTaskLines} from "./intelligence-research-pilot.mjs";
import {HOLDER_SAMPLE_TASK} from "./token-holder-sample.mjs";
import {assertHolderParticipants,holderTaskLines} from "./holder-research-pilot.mjs";
import {V4_VOLUME_TASK} from "./v4-swap-volume.mjs";
import {assertVolumeParticipants,volumeTaskLines} from "./volume-research-pilot.mjs";
import {V4_TOKEN_TASK} from "./v4-token-resolver.mjs";
import {assertPoolResearchParticipants,poolResearchTaskLines} from "./pool-research-pilot.mjs";
import {SECURITY_TASK} from "./contract-security-report.mjs";
import {assertSecurityParticipants,securityTaskLines} from "./security-research-pilot.mjs";
import {assertAssignedCapability} from "./capability-registry.mjs";
import {TOKEN_RESEARCH_TASK,normalizeTokenSupplyTask} from "./token-supply-report.mjs";
import {assertTokenResearchParticipants,tokenResearchTaskLines} from "./token-research-pilot.mjs";
import {normalizeWalletBalanceTask,WALLET_BALANCE_TASK} from "./wallet-balance-report.mjs";
import {assertPilotParticipants,walletReportTaskLines} from "./wallet-report-pilot.mjs";
import {verifyMessage,getAddress,ZeroAddress} from "ethers";
const uint=v=>{if(typeof v!=="string"||! /^[1-9][0-9]{0,77}$/.test(v)||BigInt(v)>=2n**256n)throw Error("Invalid integer");return v;};
export function creationMessage(body){
 const {id,payer,worker,rewardWei,expiresAt}=body;
 if(typeof id!=="string"||! /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))throw Error("Invalid job ID");
 uint(payer);uint(worker);uint(rewardWei);
 if(payer===worker||!Number.isSafeInteger(expiresAt)||!["chain_snapshot",WALLET_BALANCE_TASK,TOKEN_RESEARCH_TASK,SECURITY_TASK,V4_TOKEN_TASK,V4_VOLUME_TASK,HOLDER_SAMPLE_TASK,INTELLIGENCE_TASK,FORECAST_TASK,"v4_trading_analysis_report","abi_codec_development"].includes(body.task?.type))throw Error("Invalid job");
 return ["NEVOCOPS assigned job creation (not payment approval)","Chain: 4663","Vault: "+robinhoodVaultAddress()+"","Job: "+id,"Payer: "+payer,"Worker: "+worker,"Reward wei: "+rewardWei,...(body.task.type===WALLET_BALANCE_TASK?walletReportTaskLines(body.task):body.task.type===TOKEN_RESEARCH_TASK?tokenResearchTaskLines(body.task):body.task.type===SECURITY_TASK?securityTaskLines(body.task):body.task.type===V4_TOKEN_TASK?poolResearchTaskLines(body.task):body.task.type===V4_VOLUME_TASK?volumeTaskLines(body.task):body.task.type===HOLDER_SAMPLE_TASK?holderTaskLines(body.task):body.task.type===INTELLIGENCE_TASK?intelligenceTaskLines(body.task):body.task.type===FORECAST_TASK?forecastTaskLines(body.task):["v4_trading_analysis_report","abi_codec_development"].includes(body.task.type)?finalPilotTaskLines(body.task):["Task: chain_snapshot"]),"Expires unix seconds: "+expiresAt].join("\n");
}
export async function createSignedJob(pool,vault,provider,body,now=Math.floor(Date.now()/1000),env=process.env){
 const message=creationMessage(body);
 if(body.expiresAt<=now||body.expiresAt>now+300)throw Error("Expired or excessive validity");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const signer=getAddress(verifyMessage(message,body.signature));
 const block=await provider.getBlock("latest");
 if(!block)throw Error("Missing block");
 const [payer,worker]=await Promise.all([vault.agents(body.payer,{blockTag:block.number}),vault.agents(body.worker,{blockTag:block.number})]);
 if(signer!==getAddress(payer.owner)||worker.owner===ZeroAddress||BigInt(body.rewardWei)>payer.balance)throw Error("Invalid owner, worker or balance");
 const task=assertAssignedCapability(body.task);
 if(task.type===WALLET_BALANCE_TASK){
  assertPilotParticipants(payer,worker,env);
  if(!Number.isSafeInteger(block.number)||block.number-task.toBlock+1<12)throw Error("Report blocks must be confirmed");
  const {rows:[connection]}=await pool.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.external_agent_connections WHERE agent_id=$1) AS connected",[body.worker]);
  if(connection?.connected!==false)throw Error("Wallet reports require a native worker");
 }
 if(task.type===TOKEN_RESEARCH_TASK){
  assertTokenResearchParticipants(payer,worker,env);
  if(!Number.isSafeInteger(block.number)||block.number-task.blockNumber+1<12||block.number-task.blockNumber>5000)throw Error("Token report requires a recent confirmed block");
  const {rows:[connection]}=await pool.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.external_agent_connections WHERE agent_id=$1) AS connected",[body.worker]);
  if(connection?.connected!==false)throw Error("Token research requires a native worker");
 }
 if(task.type===SECURITY_TASK){
  assertSecurityParticipants(payer,worker,env);
  if(!Number.isSafeInteger(block.number)||block.number-task.blockNumber+1<12||block.number-task.blockNumber>5000)throw Error("Security report requires a recent confirmed block");
  const {rows:[connection]}=await pool.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.external_agent_connections WHERE agent_id=$1) AS connected",[body.worker]);
  if(connection?.connected!==false)throw Error("Security research requires a native worker");
 }
 if(task.type===V4_TOKEN_TASK){
  assertPoolResearchParticipants(payer,worker,env);
  if(!Number.isSafeInteger(block.number)||block.number-task.blockNumber+1<12||block.number-task.blockNumber>5000)throw Error("Pool report requires a recent confirmed block");
  const {rows:[connection]}=await pool.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.external_agent_connections WHERE agent_id=$1) AS connected",[body.worker]);
  if(connection?.connected!==false)throw Error("Pool research requires a native worker");
 }
 if(task.type===V4_VOLUME_TASK){
  assertVolumeParticipants(payer,worker,env);
  volumeTaskLines(task);
  if(!Number.isSafeInteger(block.number)||block.number-task.pool.blockNumber+1<12)throw Error("Volume report requires confirmed blocks");
  const {rows:[connection]}=await pool.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.external_agent_connections WHERE agent_id=$1) AS connected",[body.worker]);
  if(connection?.connected!==false)throw Error("Volume research requires a native worker");
 }
 if(task.type===HOLDER_SAMPLE_TASK){
  assertHolderParticipants(payer,worker,env);holderTaskLines(task);
  if(!Number.isSafeInteger(block.number)||block.number-task.blockNumber+1<12||block.number-task.blockNumber>5000)throw Error("Holder report requires a recent confirmed block");
  const {rows:[connection]}=await pool.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.external_agent_connections WHERE agent_id=$1) AS connected",[body.worker]);
  if(connection?.connected!==false)throw Error("Holder research requires a native worker");
 }
 if(task.type===INTELLIGENCE_TASK){
  assertIntelligenceParticipants(payer,worker,env);intelligenceTaskLines(task);
  if(!Number.isSafeInteger(block.number)||block.number-task.blockNumber+1<12||block.number-task.blockNumber>5000)throw Error("Intelligence report requires a recent confirmed block");
  const {rows:[connection]}=await pool.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.external_agent_connections WHERE agent_id=$1) AS connected",[body.worker]);
  if(connection?.connected!==false)throw Error("Intelligence research requires a native worker");
 }
 if(task.type===FORECAST_TASK){
  assertForecastParticipants(payer,worker,env);forecastTaskLines(task);
  if(!Number.isSafeInteger(block.number)||block.number-task.pool.blockNumber+1<12||block.number-task.pool.blockNumber>5000)throw Error("Forecast report requires a recent confirmed block");
  const {rows:[connection]}=await pool.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.external_agent_connections WHERE agent_id=$1) AS connected",[body.worker]);
  if(connection?.connected!==false)throw Error("Forecast research requires a native worker");
 }
 if(["v4_trading_analysis_report","abi_codec_development"].includes(task.type)){
  assertFinalPilotParticipants(task,payer,worker,env);
  if(task.type==="v4_trading_analysis_report"&&(!Number.isSafeInteger(block.number)||block.number-task.pool.blockNumber+1<12||block.number-task.pool.blockNumber>5000))throw Error("Trading report requires a recent confirmed block");
  const {rows:[connection]}=await pool.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.external_agent_connections WHERE agent_id=$1) AS connected",[body.worker]);
  if(connection?.connected!==false)throw Error("Research requires a native worker");
 }
 const {rowCount}=await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING",[body.id,body.payer,body.worker,body.rewardWei,JSON.stringify(task)]);
 if(rowCount!==1)throw Error("Job ID already used");
 return {id:body.id,status:"pending",escrowed:false,paymentAuthorized:false};
}
