import {formatEther,formatUnits} from "ethers";
import {jobUuid,jobType,isResearchTrial} from "./job-lifecycle.js";
export const hasJobResult=j=>j?.has_result===true||!!j?.result?.result;
export const hasVerifiedResult=j=>hasJobResult(j)&&j.evidence_status==="verified"&&(!j.result?.result||(typeof j.result.digest==="string"&&/^[a-f0-9]{64}$/i.test(j.result.digest)&&j.evidence_result_digest===j.result.digest));
const clean=v=>v==null?"Unavailable":String(v).replace(/[\r\n\t]+/g," ").replace(/[\u0000-\u001f\u007f]/g,"");
const time=v=>{if(v==null)return "Unavailable";const d=new Date(v);return Number.isFinite(d.getTime())?d.toISOString():"Unavailable";};
const amount=v=>{try{return formatEther(v)+" ETH";}catch{return "Unavailable";}};
const supply=r=>{try{return Number.isInteger(r.decimals)&&r.decimals>=0&&r.decimals<=80?formatUnits(BigInt(r.totalSupplyRaw),r.decimals):clean(r.totalSupplyRaw)+" raw units";}catch{return "Unavailable";}};
const observed=v=>v?.status==="value_observed"?clean(v.value):clean(v?.status);
const target=v=>v?clean(v.address)+" · "+(v.hasCode?"runtime code observed":"no runtime code"):"None observed";
export function poolSpot(r){
 try{
  if(r?.priceStatus!=="available"||!/^\d{1,220}$/.test(r.priceNumerator)||!/^\d{1,220}$/.test(r.priceDenominator))return "Unavailable";
  const n=BigInt(r.priceNumerator),d=BigInt(r.priceDenominator);if(n<=0n||d<=0n)return "Unavailable";
  const scale=10n**12n,q=n*scale/d;
  if(q===0n)return "<0.000000000001";
  return (q/scale).toString()+"."+String(q%scale).padStart(12,"0").replace(/0+$/,"").padEnd(1,"0");
 }catch{return "Unavailable";}
}
export function poolReportFields(r){
 const fields=[["Token contract",r.token],["Block",r.blockNumber],["Block hash",r.blockHash],["Observed code boundary",r.codeBoundary?.presentBlock],["Discovery from block",r.discoveryScope?.fromBlock],["Discovery to block",r.discoveryScope?.toBlock],["Discovery status",r.status],["Pools found",Array.isArray(r.reports)?r.reports.length:null],["Registry membership verified","No"]];
 for(const [i,p] of (Array.isArray(r.reports)?r.reports.slice(0,4):[]).entries()){
  const v=p?.report?.result??{},prefix="Pool "+(i+1)+" ";
  fields.push([prefix+"ID",v.poolId],[prefix+"token",v.token],[prefix+"currency 0",v.currency0],[prefix+"currency 1",v.currency1],[prefix+"pool key fee",v.fee],[prefix+"tick spacing",v.tickSpacing],[prefix+"quote currency",v.quoteToken],[prefix+"spot quote per token (truncated to 12 decimals)",poolSpot(v)],[prefix+"price status",v.priceStatus],[prefix+"exact numerator",v.priceNumerator],[prefix+"exact denominator",v.priceDenominator],[prefix+"active liquidity (raw, not TVL)",v.activeLiquidityRaw],[prefix+"LP fee (millionths)",v.lpFee],[prefix+"hook",v.hooks],[prefix+"evidence digest",p?.report?.digest]);
 }
 return fields;
}
const units=(v,d)=>{try{return Number.isInteger(d)&&d>=0&&d<=80&&/^\d+$/.test(v)?formatUnits(BigInt(v),d):"Unavailable";}catch{return "Unavailable";}};
export function volumeReportFields(r){
 return [["Token",r.pool?.token],["Pool ID",r.pool?.poolId],["Quote currency",r.quoteToken],["From block",r.fromBlock],["To block",r.pool?.blockNumber],["From timestamp (UTC)",time(r.fromTimestamp*1000)],["To timestamp (UTC)",time(r.toTimestamp*1000)],["Total swaps",r.swapCount],["Buy swaps",r.buySwaps],["Sell swaps",r.sellSwaps],["Unclassified swaps",r.unclassifiedSwaps],["Unique transactions",r.uniqueTransactions],["Token volume",units(r.tokenVolumeRaw,r.tokenDecimals)],["Quote volume",units(r.quoteVolumeRaw,r.quoteDecimals)],["Buy quote volume",units(r.buyQuoteVolumeRaw,r.quoteDecimals)],["Sell quote volume",units(r.sellQuoteVolumeRaw,r.quoteDecimals)],["Token volume (raw)",r.tokenVolumeRaw],["Quote volume (raw)",r.quoteVolumeRaw],["Buy quote volume (raw)",r.buyQuoteVolumeRaw],["Sell quote volume (raw)",r.sellQuoteVolumeRaw],["From block hash",r.fromBlockHash],["To block hash",r.toBlockHash],["Event digest",r.eventDigest]];
}
export function sharePercent(bps){
 if(bps==null||typeof bps!=="string"||!/^\d{1,5}$/.test(bps)||BigInt(bps)>10000n)return "Unavailable";
 const n=BigInt(bps);return String(n/100n)+"."+String(n%100n).padStart(2,"0")+"%";
}
export function holderReportFields(r){
 const fields=[["Token contract",r.token],["Block",r.blockNumber],["Block hash",r.blockHash],["Timestamp (UTC)",time(r.timestamp*1000)],["Sample addresses",Array.isArray(r.addresses)?r.addresses.length:null],["Nonzero sampled addresses",r.sampleNonzeroAddresses],["Reported total supply",units(r.totalSupplyRaw,r.decimals)],["Sample balance",units(r.sampleBalanceRaw,r.decimals)],["Sample share of reported supply (rounded down)",sharePercent(r.sampleShareBps)],["Supply digest",r.supplyDigest]];
 for(const [i,h] of (Array.isArray(r.holders)?r.holders.slice(0,8):[]).entries()){
  const p="Address "+(i+1)+" ";fields.push([p+"wallet",h.address],[p+"balance",units(h.balanceRaw,r.decimals)],[p+"raw balance",h.balanceRaw],[p+"share (rounded down)",sharePercent(h.shareBps)]);
 }
 return fields;
}
export function intelligenceReportFields(r){
 const sections=r.sections??{},fields=[["Token",r.token],["Confirmed block",r.blockNumber],["Block hash",r.blockHash],["Timestamp (UTC)",time(r.timestamp*1000)],["Coverage",r.coverage]];
 for(const key of ["supply","security","launch","holders"]){
  const out=sections[key],type=out?.result?.type;
  if(!out){fields.push([key+" section","Not requested or unavailable"]);continue;}
  if(Object.hasOwn(types,type)&&type!=="market_intelligence_report"){fields.push([key+" evidence digest",out.digest],...types[type].fields(out.result).map(([k,v])=>[key+" / "+k,v]));}
 }
 for(const [i,m] of (Array.isArray(sections.markets)?sections.markets.slice(0,4):[]).entries()){
  fields.push(["Market "+(i+1)+" pool",m.poolId],["Market "+(i+1)+" volume digest",m.volume?.digest]);
  if(m.volume?.result)fields.push(...volumeReportFields(m.volume.result).map(([k,v])=>["Market "+(i+1)+" / "+k,v]));
 }
 for(const [key,value] of Object.entries(r.availability??{}))fields.push(["Availability / "+key,value]);
 return fields;
}
export function forecastReportFields(r){
 const fields=[["Token",r.pool?.token],["Pool ID",r.pool?.poolId],["Origin block",r.pool?.blockNumber],["Target block",r.targetBlock],["Block hash",r.blockHash],["Sample count",r.sampleCount],["Step blocks",r.stepBlocks],["Model",r.model],["Forecast log return (bps)",r.forecastLogReturnBps],["Baseline log return (bps)",r.baselineForecastLogReturnBps],["Backtest predictions",r.backtest?.evaluatedPredictions],["Drift MAE (log bps)",r.backtest?.drift?.maeLogBps],["Drift RMSE (log bps)",r.backtest?.drift?.rmseLogBps],["Baseline MAE (log bps)",r.backtest?.baseline?.maeLogBps],["Baseline RMSE (log bps)",r.backtest?.baseline?.rmseLogBps],["Outcome status",r.outcomeStatus]];
 for(const [i,x] of (Array.isArray(r.samples)?r.samples.slice(0,16):[]).entries())fields.push(["Sample "+(i+1)+" block",x.blockNumber],["Sample "+(i+1)+" block hash",x.blockHash],["Sample "+(i+1)+" sqrtPriceX96",x.sqrtPriceX96],["Sample "+(i+1)+" active liquidity (raw)",x.activeLiquidityRaw]);
 return fields;
}
export function tradingReportFields(r){
 const s=r.summary??{},fields=[["Token",r.pool?.token],["Pool ID",r.pool?.poolId],["Block hash",r.blockHash],["Coverage",r.coverage],["Net buy quote (raw)",s.netBuyQuoteRaw],["Buy quote share",sharePercent(s.buyQuoteShareBps)],["LP fee (pips)",s.lpFeePips],["Observations",s.observations?.join(", ")],["Execution costs","Unavailable"],["Trade recommendation","None"],["Execution authorized","No"]];
 if(r.sections?.state?.result){const p=r.sections.state.result;fields.push(["Spot quote",poolSpot(p)],["Active liquidity (raw)",p.activeLiquidityRaw],["Pool evidence digest",r.sections.state.digest]);}
 if(r.sections?.volume?.result)fields.push(...volumeReportFields(r.sections.volume.result),["Volume evidence digest",r.sections.volume.digest]);
 if(r.sections?.forecast?.result)fields.push(...forecastReportFields(r.sections.forecast.result),["Forecast evidence digest",r.sections.forecast.digest]);
 return fields;
}
export function developmentReportFields(r){
 return [["Generator",r.generator],["Function count",r.acceptance?.functionCount],["Vector count",r.acceptance?.vectorCount],["Acceptance",r.acceptance?.referenceCodecRoundTrips],["Artifact filename",r.artifact?.filename],["Artifact SHA-256",r.artifact?.sha256],["Generated source",r.artifact?.source],["Acceptance vectors",JSON.stringify(r.vectors??[])]];
}
const types={
 v4_trading_analysis_report:{title:"Trading analysis",fields:tradingReportFields,note:"Historical single-pool evidence, not trading advice or execution authorization. Payment requires separate authorization."},
 abi_codec_development:{title:"ABI codec development",fields:developmentReportFields,note:"Deterministic read-only ABI codec generation only. No arbitrary code execution, repository writes; payment requires separate authorization."},
 v4_pool_forecast_report:{title:"Pool forecasting",fields:forecastReportFields,note:"Historical single-pool model, block-based horizon and rolling backtest. Not a live performance record, calibrated probability, executable quote or trading signal. Payment requires separate authorization."},
 market_intelligence_report:{title:"Market intelligence",fields:intelligenceReportFields,note:"Bounded historical V4 launch-window research only; not an audit, global holder ranking, USD valuation, 24-hour volume or investment advice. Payment requires separate authorization."},
 token_holder_sample_report:{title:"Holder sample analysis",fields:holderReportFields,note:"Only explicitly sampled addresses; not a global holder count, top-holder ranking or ownership distribution. Shares use reported total supply rounded down to basis points, not circulating supply. Addresses do not identify beneficial owners. Payment requires separate authorization."},
 v4_swap_volume_report:{title:"Trading volume research",fields:volumeReportFields,note:"Single V4 pool and bounded confirmed block interval. Classified core swap deltas only; excludes unclassified volume and hook settlement adjustments. Not USD volume, 24-hour volume, or all-market activity. Unique transactions are not unique traders. Payment requires separate authorization."},
 v4_token_launch_report:{title:"Token price & liquidity",fields:poolReportFields,note:"Bounded V4 launch-window discovery only; assumes persistent code history. No pools found does not imply no liquidity elsewhere. Historical spot ratio is not an executable quote or USD price; active liquidity is not TVL. Registry membership is not verified. Payment requires separate authorization."},
 contract_security_report:{title:"Contract security observations",fields:r=>[["Contract",r.contract],["Block",r.blockNumber],["Block hash",r.blockHash],["Runtime bytecode (bytes)",r.runtimeCodeBytes],["Runtime code hash",r.runtimeCodeHash],["Minimal proxy target",target(r.minimalProxyTarget)],["Implementation",target(r.implementation)],["Admin",target(r.admin)],["Beacon",target(r.beacon)],["Beacon target",target(r.beaconTarget)],["Owner getter",observed(r.owner)],["Paused getter",observed(r.paused)],["Indicators",Array.isArray(r.signals)&&r.signals.length?r.signals.join(", "):"No listed indicators observed"]],note:"Read-only standard proxy and getter observations. Not a security audit or proof of safety. Payment requires separate authorization."},
 chain_snapshot:{title:"Robinhood Chain chain snapshot",fields:r=>[["Block number",r.blockNumber],["Chain ID",r.chainId],["Block timestamp (UTC)",time(r.timestamp*1000)],["Block hash",r.blockHash]],note:"Historical chain observation at the recorded block, not a current market report."},
 wallet_balance_report:{title:"Wallet balance report",fields:r=>[["Wallet",r.address],["From block",r.fromBlock],["From block hash",r.fromBlockHash],["To block",r.toBlock],["To block hash",r.toBlockHash],["Starting balance",amount(r.startBalanceWei)],["Ending balance",amount(r.endBalanceWei)],["Net balance change",amount(r.netChangeWei)]],note:"Net balance change is not a breakdown of transfers or trading profit."},
 token_supply_report:{title:"Token supply report",fields:r=>[["Token contract",r.token],["Name",r.name],["Symbol",r.symbol],["Decimals",r.decimals],["Total supply",supply(r)],["Raw supply",r.totalSupplyRaw],["Block",r.blockNumber],["Block hash",r.blockHash],["Contract fingerprint",r.contractCodeSha256]],note:"Read-only research trial; no payment. Total supply is not circulating supply, price, market cap or safety assessment."}
};
export function jobReportSummary(job){
 const r=job?.result?.result,type=jobType(job);
 if(!jobUuid(job?.id)||!r||r.type!==type||!Object.hasOwn(types,type)||typeof job.result.digest!=="string"||!/^[a-f0-9]{64}$/i.test(job.result.digest))return null;
 const spec=types[type];return {title:spec.title,fields:spec.fields(r),note:spec.note,verified:hasVerifiedResult(job)};
}
export function buildJobReport(job){
 const r=job?.result?.result,type=jobType(job);
 if(!jobUuid(job?.id)||!r||r.type!==type||!Object.hasOwn(types,type)||typeof job.result.digest!=="string"||!/^[a-f0-9]{64}$/i.test(job.result.digest))return null;
 const spec=types[type],verified=job.evidence_status==="verified"&&job.evidence_result_digest===job.result.digest;
 const settled=job.status==="completed"&&job.payment_status==="confirmed";
 const fields=spec.fields(r);
 const meta=[["Job ID",job.id],["Payer agent",job.payer_agent],["Worker agent",job.worker_agent],["Created at (UTC)",time(job.created_at)],["Evidence",verified?"Verified at recorded check":"Not verified for this result"],["Verification source",verified?job.evidence_source:null],["Evidence checked at (UTC)",verified?time(job.evidence_checked_at):null],["Result digest",job.result.digest],["Payment status",isResearchTrial(job)?"Not payable":settled?"Confirmed":job.payment_status??"Not confirmed"],["Reward",isResearchTrial(job)?"No payment":amount(job.reward_wei)],["Payment transaction",settled?job.payment_tx_hash:null]];
 const lines=a=>a.map(([k,v])=>k+": "+clean(v));
 return {filename:"verion-"+type+"-"+job.id+".txt",text:[spec.title,"VERION job deliverable","",...lines(fields),"",...lines(meta),"",spec.note,"Recorded evidence is a historical check, not a guarantee of current finality or payment authorization."].join("\n")+"\n"};
}
