import {isDeepStrictEqual} from "node:util";
import {createHash} from "node:crypto";
import {normalizeForecastTask,executeForecastReport} from "./v4-forecast-report.mjs";
import {executeV4Report} from "./v4-pool-report.mjs";
import {executeV4VolumeReport} from "./v4-swap-volume.mjs";
export const TRADING_ANALYSIS_TASK="v4_trading_analysis_report";
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
const exact=(o,k)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...k].sort().join(",");
export function normalizeTradingAnalysisTask(t){
 if(!exact(t,["type","pool","sampleCount","stepBlocks","fromBlock"])||t.type!==TRADING_ANALYSIS_TASK||!Number.isSafeInteger(t.fromBlock)||t.fromBlock<1)throw Error("Invalid trading analysis task");
 const f=normalizeForecastTask({type:"v4_pool_forecast_report",pool:t.pool,sampleCount:t.sampleCount,stepBlocks:t.stepBlocks});
 if(t.fromBlock>f.pool.blockNumber||f.pool.blockNumber-t.fromBlock+1>2000)throw Error("Invalid analysis volume range");
 return {type:TRADING_ANALYSIS_TASK,pool:f.pool,sampleCount:f.sampleCount,stepBlocks:f.stepBlocks,fromBlock:t.fromBlock};
}
function checked(out,type,hashField,anchor){
 if(out?.paymentAuthorized!==false||out.result?.type!==type||out.result.chainId!==99901||out.result[hashField]!==anchor||out.digest!==digest(out.result))throw Error("Trading analysis evidence mismatch");
 return out;
}
export function summarizeTradingEvidence(state,volume,forecast){
 const r=state.result,v=volume.result,f=forecast.result;
 const buys=BigInt(v.buyQuoteVolumeRaw),sells=BigInt(v.sellQuoteVolumeRaw),total=buys+sells;
 if(total!==BigInt(v.quoteVolumeRaw)||v.swapCount!==v.buySwaps+v.sellSwaps+v.unclassifiedSwaps)throw Error("Inconsistent trading activity totals");
 const comparison=f.backtest.drift.maeLogBps<f.backtest.baseline.maeLogBps?"lower_historical_mae":f.backtest.drift.maeLogBps>f.backtest.baseline.maeLogBps?"higher_historical_mae":"equal_historical_mae";
 const observations=[];
 if(r.hooks!=="0x"+"0".repeat(40))observations.push("pool_has_hook_effects_not_modeled");
 if(r.fee===8388608)observations.push("dynamic_lp_fee");
 if(total===0n)observations.push("no_classified_quote_volume_in_window");
 if(v.unclassifiedSwaps>0)observations.push("unclassified_swaps_excluded_from_volume");
 if(comparison!=="lower_historical_mae")observations.push("drift_not_better_than_persistence_on_sample_mae");
 observations.push("live_prediction_accuracy_unverified","execution_costs_unavailable");
 return {quoteToken:r.quoteToken,spotPrice:{numerator:r.priceNumerator,denominator:r.priceDenominator,status:r.priceStatus},activeLiquidityRaw:r.activeLiquidityRaw,lpFeePips:r.lpFee,protocolFeeRaw:r.protocolFee,swapCount:v.swapCount,uniqueTransactions:v.uniqueTransactions,buySwaps:v.buySwaps,sellSwaps:v.sellSwaps,unclassifiedSwaps:v.unclassifiedSwaps,quoteVolumeRaw:v.quoteVolumeRaw,netBuyQuoteRaw:String(buys-sells),buyQuoteShareBps:total===0n?null:String(buys*10000n/total),forecast:{targetBlock:f.targetBlock,logReturnBps:f.forecastLogReturnBps,baselineLogReturnBps:f.baselineForecastLogReturnBps,historicalDriftMAE:f.backtest.drift.maeLogBps,historicalBaselineMAE:f.backtest.baseline.maeLogBps,evaluatedPredictions:f.backtest.evaluatedPredictions,comparison},observations,executionCosts:{gas:null,slippage:null,hookSettlement:null,roundTripCost:null},tradeRecommendation:null,executionAuthorized:false};
}
export async function executeTradingAnalysis(task,p){
 const t=normalizeTradingAnalysisTask(task),n=t.pool.blockNumber;
 const state=await executeV4Report(t.pool,p),hash=state.result.blockHash;
 checked(state,"v4_pool_report","blockHash",hash);
 const volume=checked(await executeV4VolumeReport({type:"v4_swap_volume_report",pool:t.pool,fromBlock:t.fromBlock},p),"v4_swap_volume_report","toBlockHash",hash);
 const forecast=checked(await executeForecastReport({type:"v4_pool_forecast_report",pool:t.pool,sampleCount:t.sampleCount,stepBlocks:t.stepBlocks},p),"v4_pool_forecast_report","blockHash",hash);
 const r=state.result,latest=forecast.result.samples.at(-1);
 if(latest.blockNumber!==n||latest.sqrtPriceX96!==r.sqrtPriceX96||latest.activeLiquidityRaw!==r.activeLiquidityRaw||latest.timestamp!==r.timestamp||volume.result.toTimestamp!==r.timestamp)throw Error("Inconsistent trading analysis anchor");
 const block=await p.getBlock(n);
 if(!block||block.number!==n||block.hash?.toLowerCase()!==hash||block.timestamp!==r.timestamp)throw Error("Trading analysis block changed");
 const result={...t,chainId:99901,blockHash:hash,timestamp:r.timestamp,sections:{state,volume,forecast},summary:summarizeTradingEvidence(state,volume,forecast),coverage:"single_pool_bounded_historical_research",limitations:["not_trade_advice","not_executable_quote","not_market_wide","no_live_performance_proof","no_net_profit_estimate"],paymentAuthorized:false};
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifyTradingAnalysis(task,submitted,p){
 if(!exact(submitted,["result","digest","paymentAuthorized"])||submitted.paymentAuthorized!==false)throw Error("Invalid trading analysis envelope");
 const expected=await executeTradingAnalysis(task,p);
 if(!submitted.result||!isDeepStrictEqual(submitted.result,expected.result)||submitted.digest!==expected.digest)throw Error("Trading analysis evidence mismatch");
 return {state:"evidence_verified",taskType:TRADING_ANALYSIS_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
