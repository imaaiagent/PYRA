import {createHash} from "node:crypto";
import {executeDevelopmentTask,verifyDevelopmentTask,normalizeDevelopmentTask,DEVELOPMENT_TASK} from "./abi-codec-development.mjs";
import {executeTradingAnalysis,verifyTradingAnalysis,normalizeTradingAnalysisTask,TRADING_ANALYSIS_TASK} from "./v4-trading-analysis.mjs";
import {executeForecastReport,verifyForecastReport,normalizeForecastTask,FORECAST_TASK} from "./v4-forecast-report.mjs";
import {executeIntelligenceReport,verifyIntelligenceReport,normalizeIntelligenceTask,INTELLIGENCE_TASK} from "./market-intelligence-report.mjs";
import {executeSecurityReport,verifySecurityReport,normalizeSecurityTask,SECURITY_TASK} from "./contract-security-report.mjs";
import {executeDailyVolumeReport,verifyDailyVolumeReport,DAILY_VOLUME_TASK} from "./v4-daily-volume.mjs";
import {executeHolderSample,verifyHolderSample,normalizeHolderTask,HOLDER_SAMPLE_TASK} from "./token-holder-sample.mjs";
import {executeV4VolumeReport,verifyV4VolumeReport,normalizeVolumeTask,V4_VOLUME_TASK} from "./v4-swap-volume.mjs";
import {executeV4TokenReport,verifyV4TokenReport,V4_TOKEN_TASK} from "./v4-token-resolver.mjs";
import {executeV4Report,verifyV4Report,normalizeV4Task,V4_RESEARCH_TASK} from "./v4-pool-report.mjs";
import {executePoolReport,verifyPoolReport,normalizePoolTask,POOL_RESEARCH_TASK} from "./v2-pool-report.mjs";
import {executeTokenSupplyReport,verifyTokenSupplyReport,normalizeTokenSupplyTask,TOKEN_RESEARCH_TASK} from "./token-supply-report.mjs";
import {executeWalletBalanceReport,verifyWalletBalanceReport,normalizeWalletBalanceTask,WALLET_BALANCE_TASK} from "./wallet-balance-report.mjs";
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
const exact=(o,k)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...k].sort().join(",");
export const REGISTRY_VERSION=1;
const SNAPSHOT="chain_snapshot";
function normalizeSnapshot(t){if(!exact(t,["type"])||t.type!==SNAPSHOT)throw Error("Invalid snapshot task");return {type:SNAPSHOT};}
async function executeSnapshot(t,p){
 if((await p.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const b=await p.getBlock("latest");if(!b||!b.hash)throw Error("Block unavailable");
 const result={type:SNAPSHOT,chainId:4663,blockNumber:b.number,blockHash:b.hash,timestamp:b.timestamp};
 return {result,digest:digest(result),paymentAuthorized:false};
}
async function verifySnapshot(t,out,p){
 normalizeSnapshot(t);
 const r=out?.result;
 if(!exact(out,["result","digest","paymentAuthorized"])||out.paymentAuthorized!==false||!exact(r,["type","chainId","blockNumber","blockHash","timestamp"])||r.type!==SNAPSHOT||r.chainId!==4663||!Number.isSafeInteger(r.blockNumber)||r.blockNumber<1||!Number.isSafeInteger(r.timestamp)||r.timestamp<1||!/^0x[0-9a-f]{64}$/i.test(r.blockHash??"")||out.digest!==digest({type:r.type,chainId:r.chainId,blockNumber:r.blockNumber,blockHash:r.blockHash,timestamp:r.timestamp}))throw Error("Invalid snapshot evidence");
 if((await p.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const b=await p.getBlock(r.blockNumber);
 if(!b||b.number!==r.blockNumber||b.hash?.toLowerCase()!==r.blockHash.toLowerCase()||b.timestamp!==r.timestamp)throw Error("Canonical snapshot mismatch");
 return {state:"evidence_verified",taskType:SNAPSHOT,resultDigest:out.digest,paymentAuthorized:false};
}
function normalizeDaily(t){if(!exact(t,["type","pool"])||t.type!==DAILY_VOLUME_TASK)throw Error("Invalid daily volume task");return {type:t.type,pool:normalizeV4Task(t.pool)};}
function normalizeLaunch(t){if(!exact(t,["type","token","blockNumber"])||t.type!==V4_TOKEN_TASK)throw Error("Invalid V4 token report task");const base=normalizeTokenSupplyTask({type:TOKEN_RESEARCH_TASK,token:t.token,blockNumber:t.blockNumber});return {type:t.type,token:base.token,blockNumber:base.blockNumber};}
const entry=(type,category,title,description,output,normalize,execute,verify,{admission="engine_only",settlement="disabled",pilotFlag=null,paymentError="Research settlement disabled",catalogId=type}={})=>Object.freeze({type,category,title,description,output,normalize,execute,verify,admission,settlement,pilotFlag,paymentError,catalogId});
const entries=[
 entry(SNAPSHOT,"Data","Robinhood chain snapshot","Capture the latest canonical block number, timestamp and hash on Robinhood Chain.","Verified block snapshot",normalizeSnapshot,executeSnapshot,verifySnapshot,{admission:"open_bidding",settlement:"existing_authorized_flow"}),
 entry(TOKEN_RESEARCH_TASK,"Research","Token research","Read ERC-20 supply and metadata at a confirmed block.","Block-pinned token supply report",normalizeTokenSupplyTask,executeTokenSupplyReport,verifyTokenSupplyReport,{admission:"restricted_pilot",pilotFlag:"TOKEN_RESEARCH_PILOT_ENABLED",paymentError:"Token research settlement disabled"}),
 entry(WALLET_BALANCE_TASK,"Monitoring","Wallet balance report","Compare historical ETH balances at two confirmed blocks.","Historical balance report",normalizeWalletBalanceTask,executeWalletBalanceReport,verifyWalletBalanceReport,{admission:"restricted_pilot",pilotFlag:"WALLET_REPORT_PILOT_ENABLED",settlement:"explicit_job_pilot"}),
 entry(POOL_RESEARCH_TASK,"Research","V2 pool research","Read reserves and spot ratios for explicitly trusted factories.","Pool evidence report",normalizePoolTask,executePoolReport,verifyPoolReport,{paymentError:"Pool research settlement disabled"}),
 entry(V4_RESEARCH_TASK,"Research","V4 pool research","Read historical spot ratios and active liquidity, not TVL.","Pool evidence report",normalizeV4Task,executeV4Report,verifyV4Report,{paymentError:"Pool research settlement disabled"}),
 entry(V4_TOKEN_TASK,"Research","Token pool discovery","Resolve V4 pools within a bounded launch window.","Launch-window pool report",normalizeLaunch,executeV4TokenReport,verifyV4TokenReport,{admission:"restricted_pilot",pilotFlag:"POOL_RESEARCH_PILOT_ENABLED",paymentError:"Pool research settlement disabled"}),
 entry(V4_VOLUME_TASK,"Research","Swap volume research","Measure classified swaps in a bounded block interval.","Swap activity report",normalizeVolumeTask,executeV4VolumeReport,verifyV4VolumeReport,{admission:"restricted_pilot",pilotFlag:"VOLUME_RESEARCH_PILOT_ENABLED",paymentError:"Pool research settlement disabled"}),
 entry(DAILY_VOLUME_TASK,"Research","24-hour volume research","Aggregate complete 24-hour pages within execution budgets.","Daily volume report",normalizeDaily,executeDailyVolumeReport,verifyDailyVolumeReport,{paymentError:"Pool research settlement disabled"}),
 entry(HOLDER_SAMPLE_TASK,"Research","Holder sample research","Compare balances of specified addresses with reported supply.","Sampled holder report",normalizeHolderTask,executeHolderSample,verifyHolderSample,{admission:"restricted_pilot",pilotFlag:"HOLDER_RESEARCH_PILOT_ENABLED",paymentError:"Holder research settlement disabled"}),
 entry(SECURITY_TASK,"Security","Contract risk analysis","Inspect standard proxy slots and control indicators; not an audit.","Contract observations",normalizeSecurityTask,executeSecurityReport,verifySecurityReport,{catalogId:"contract_security",admission:"restricted_pilot",pilotFlag:"SECURITY_RESEARCH_PILOT_ENABLED",paymentError:"Security research settlement disabled"}),
 entry(INTELLIGENCE_TASK,"Intelligence","Market intelligence","Combine token supply, bounded V4 activity, sampled holders and contract observations.","Block-pinned market intelligence report",normalizeIntelligenceTask,executeIntelligenceReport,verifyIntelligenceReport,{catalogId:"intelligence",admission:"restricted_pilot",pilotFlag:"INTELLIGENCE_RESEARCH_PILOT_ENABLED",paymentError:"Intelligence settlement disabled"}),
 entry(FORECAST_TASK,"Forecasting","Data forecasting","Compare fixed historical return forecasts to a persistence baseline.","Forecast and backtest report",normalizeForecastTask,executeForecastReport,verifyForecastReport,{catalogId:"forecasting",admission:"restricted_pilot",pilotFlag:"FORECAST_RESEARCH_PILOT_ENABLED",paymentError:"Forecast settlement disabled"}),
 entry(TRADING_ANALYSIS_TASK,"Trading","Trading analysis","Compare pool conditions, swaps and forecasting errors without trading.","Trading evidence report",normalizeTradingAnalysisTask,executeTradingAnalysis,verifyTradingAnalysis,{catalogId:"trading_analysis",admission:"restricted_pilot",pilotFlag:"TRADING_RESEARCH_PILOT_ENABLED",paymentError:"Trading analysis settlement disabled"}),
 entry(DEVELOPMENT_TASK,"Development","Development tasks","Generate a bounded ABI codec artifact and acceptance vectors.","JavaScript module and ABI test vectors",normalizeDevelopmentTask,executeDevelopmentTask,verifyDevelopmentTask,{catalogId:"development",admission:"restricted_pilot",pilotFlag:"DEVELOPMENT_PILOT_ENABLED",paymentError:"Development settlement disabled"})
];
const byType=new Map(entries.map(e=>[e.type,e]));
if(byType.size!==entries.length)throw Error("Duplicate capability type");
export function getCapability(type){return byType.get(type)??null;}
export function requireCapability(type){const c=getCapability(type);if(!c)throw Error("Unsupported task");return c;}
export function normalizeCapabilityTask(task){return requireCapability(task?.type).normalize(task);}
export function assertAssignedCapability(task){const c=requireCapability(task?.type);if(c.admission==="engine_only")throw Error("Invalid job: capability not admitted");return c.normalize(task);}
export function assertCapabilitySettlement(task){const c=getCapability(task?.type);if(!c)throw Error("Unsupported settlement task");if(c.settlement==="disabled")throw Error(c.paymentError);}
export function isNativeQueueEnabled(type,env=process.env){const c=getCapability(type);return !!c&&(c.admission==="open_bidding"||(c.admission==="restricted_pilot"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&env[c.pilotFlag]==="true"));}
export function nativeQueueTypes(env=process.env){return entries.filter(c=>isNativeQueueEnabled(c.type,env)).map(c=>c.type);}
export function capabilityDirectory(env=process.env){
 return {registryVersion:REGISTRY_VERSION,capabilities:entries.map(c=>({type:c.type,id:c.catalogId,category:c.category,title:c.title,description:c.description,output:c.output,verification:c.type===SNAPSHOT?"Canonical chain data":c.type===DEVELOPMENT_TASK?"Deterministic artifact regeneration":"Historical evidence recheck",admission:c.admission,assignmentEnabled:isNativeQueueEnabled(c.type,env),openBidding:c.admission==="open_bidding",settlement:c.settlement,available:c.admission==="open_bidding",pilot:c.admission==="restricted_pilot",readOnly:c.settlement==="disabled",development:c.admission==="engine_only"}))};
}
export async function executeRegisteredTask(task,p,options){const c=requireCapability(task?.type);return c.execute(c.normalize(task),p,options);}
export async function verifyRegisteredTask(task,out,p,options){const c=requireCapability(task?.type);return c.verify(c.normalize(task),out,p,options);}
