import {isDeepStrictEqual} from "node:util";
import {createHash} from "node:crypto";
import {normalizeV4Task,readV4State} from "./v4-pool-report.mjs";
export const FORECAST_TASK="v4_pool_forecast_report";
const LOOKBACK=5;
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
const exact=(o,k)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...k].sort().join(",");
const rounded=x=>{if(!Number.isFinite(x))throw Error("Nonfinite forecast metric");const v=Number(x.toFixed(6));return v===0?0:v;};
export function normalizeForecastTask(t){
 if(!exact(t,["type","pool","sampleCount","stepBlocks"])||t.type!==FORECAST_TASK||!Number.isInteger(t.sampleCount)||t.sampleCount<12||t.sampleCount>32||!Number.isInteger(t.stepBlocks)||t.stepBlocks<1||t.stepBlocks>2000)throw Error("Invalid forecast task");
 const pool=normalizeV4Task(t.pool);
 if(pool.blockNumber-(t.sampleCount-1)*t.stepBlocks<1||!Number.isSafeInteger(pool.blockNumber+t.stepBlocks))throw Error("Invalid forecast block range");
 return {type:FORECAST_TASK,pool,sampleCount:t.sampleCount,stepBlocks:t.stepBlocks};
}
// Log spot return in basis points. Decimal scale cancels for relative returns.
// For currency0 the ratio is proportional to sqrtPriceX96 squared;
// currency1 is the inverse. No executable quote or USD valuation.
export function logReturnBps(a,b,tokenIs0){
 if(!/^[1-9][0-9]{0,48}$/.test(a)||!/^[1-9][0-9]{0,48}$/.test(b))throw Error("Invalid forecast price");
 const x=BigInt(a),y=BigInt(b);
 if(x<4295128739n||y<4295128739n||x>=1461446703485210103287273052203988822378723970342n||y>=1461446703485210103287273052203988822378723970342n)throw Error("Invalid forecast price");
 return (tokenIs0?1:-1)*20000*Math.log(Number(y)/Number(x));
}
const mean=values=>values.reduce((a,b)=>a+b,0)/values.length;
function metrics(rows,field){
 const errors=rows.map(r=>r[field]-r.actualLogReturnBps);
 return {maeLogBps:rounded(mean(errors.map(Math.abs))),rmseLogBps:rounded(Math.sqrt(mean(errors.map(x=>x*x))))};
}
// Fixed five-return drift model, evaluated at rolling historical origins.
// Each prediction uses only observations available at that origin.
// The zero-return persistence model is reported separately, never hidden.
export function forecastFromSamples(samples,tokenIs0){
 if(!Array.isArray(samples)||samples.length<12||samples.length>32||typeof tokenIs0!=="boolean")throw Error("Invalid forecast samples");
 const returns=[];
 for(let i=1;i<samples.length;i++)returns.push(logReturnBps(samples[i-1].sqrtPriceX96,samples[i].sqrtPriceX96,tokenIs0));
 const rows=[];
 for(let i=LOOKBACK;i<returns.length;i++){
  const predicted=mean(returns.slice(i-LOOKBACK,i));
  rows.push({originBlock:samples[i].blockNumber,targetBlock:samples[i+1].blockNumber,driftLogReturnBps:predicted,baselineLogReturnBps:0,actualLogReturnBps:returns[i]});
 }
 const drift=metrics(rows,"driftLogReturnBps"),baseline=metrics(rows,"baselineLogReturnBps");
 return {model:"fixed_five_interval_mean_log_return",baselineModel:"zero_log_return_persistence",trainingIntervals:LOOKBACK,forecastLogReturnBps:rounded(mean(returns.slice(-LOOKBACK))),baselineForecastLogReturnBps:0,backtest:{method:"rolling_origin_one_step",evaluatedPredictions:rows.length,drift,baseline,rows:rows.map(r=>({...r,driftLogReturnBps:rounded(r.driftLogReturnBps),actualLogReturnBps:rounded(r.actualLogReturnBps)}))}};
}
async function recheck(p,s){
 const b=await p.getBlock(s.blockNumber);
 if(!b||b.number!==s.blockNumber||b.hash?.toLowerCase()!==s.blockHash||b.timestamp!==s.timestamp)throw Error("Forecast sample block changed");
}
export async function executeForecastReport(task,p){
 const t=normalizeForecastTask(task),end=t.pool.blockNumber;
 if((await p.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const head=await p.getBlockNumber();
 if(!Number.isSafeInteger(head)||head-end+1<12)throw Error("Insufficient confirmations");
 const samples=[];
 for(let i=0;i<t.sampleCount;i++){
  const n=end-(t.sampleCount-1-i)*t.stepBlocks;
  const s=await readV4State(t.pool.poolId,n,p);
  if(BigInt(s.activeLiquidityRaw)<=0n)throw Error("Forecast requires active liquidity at every sample");
  if(i&&s.timestamp<samples[i-1].timestamp)throw Error("Nonmonotonic forecast timestamps");
  samples.push({blockNumber:n,blockHash:s.blockHash,timestamp:s.timestamp,sqrtPriceX96:s.sqrtPriceX96,activeLiquidityRaw:s.activeLiquidityRaw});
 }
 for(const s of samples)await recheck(p,s);
 const forecast=forecastFromSamples(samples,t.pool.token===t.pool.currency0);
 const result={...t,chainId:99901,blockHash:samples.at(-1).blockHash,timestamp:samples.at(-1).timestamp,targetBlock:end+t.stepBlocks,forecastUnit:"log_spot_return_basis_points",horizonKind:"blocks_not_wall_clock",samples,...forecast,coverage:"single_pool_historical_samples",outcomeStatus:"not_evaluated",limitations:["pool_spot_not_executable_quote","active_liquidity_not_depth","no_guarantee_or_trade_signal","historical_backtest_not_live_performance"],paymentAuthorized:false};
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifyForecastReport(task,submitted,p){
 if(!exact(submitted,["result","digest","paymentAuthorized"])||submitted.paymentAuthorized!==false)throw Error("Invalid forecast report envelope");
 const expected=await executeForecastReport(task,p);
 if(!submitted.result||!isDeepStrictEqual(submitted.result,expected.result)||submitted.digest!==expected.digest)throw Error("Forecast evidence mismatch");
 return {state:"evidence_verified",taskType:FORECAST_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
// Outcome evaluation is separate from forecast construction and only uses a
// confirmed target block. Reproducibility alone cannot establish precommitment.
export async function evaluateForecastOutcome(task,submitted,p){
 await verifyForecastReport(task,submitted,p);
 const t=normalizeForecastTask(task),r=submitted.result;
 const target=await readV4State(t.pool.poolId,r.targetBlock,p);
 if(BigInt(target.activeLiquidityRaw)<=0n)throw Error("Forecast target has no active liquidity");
 await recheck(p,r.samples.at(-1));
 const actual=logReturnBps(r.samples.at(-1).sqrtPriceX96,target.sqrtPriceX96,t.pool.token===t.pool.currency0);
 return {forecastDigest:submitted.digest,targetBlock:r.targetBlock,targetBlockHash:target.blockHash,actualLogReturnBps:rounded(actual),driftAbsoluteErrorLogBps:rounded(Math.abs(actual-r.forecastLogReturnBps)),baselineAbsoluteErrorLogBps:rounded(Math.abs(actual)),precommitmentVerified:false,paymentAuthorized:false};
}
