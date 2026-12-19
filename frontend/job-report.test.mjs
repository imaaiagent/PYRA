import {forecastAssignment} from "./src/forecast-assignment.js";
import {intelligenceAssignment} from "./src/intelligence-assignment.js";
import {holderAssignment} from "./src/holder-assignment.js";
import {volumeAssignment} from "./src/volume-assignment.js";
import test from "node:test";
import assert from "node:assert/strict";
import {buildJobReport,hasJobResult,hasVerifiedResult,poolSpot,sharePercent} from "./src/job-report.js";
const id="83d1c367-0334-4110-927c-67c1a5df6551",digest="b".repeat(64);
const job={id,task_type:"chain_snapshot",payer_agent:"2",worker_agent:"1",reward_wei:"100000000000000",created_at:"2026-12-05T06:42:06Z",status:"completed",payment_status:"confirmed",payment_tx_hash:"0x"+"c".repeat(64),evidence_status:"verified",evidence_result_digest:digest,evidence_source:"external_snapshot_review",evidence_checked_at:"2026-12-05T06:44:00Z",approval_signature:"never export",approvalMessage:"never export",result:{digest,result:{type:"chain_snapshot",chainId:4663,blockNumber:17616856,timestamp:1796448540,blockHash:"0x"+"a".repeat(64)}}};
test("readable report includes exact result and recorded verification and payment",()=>{
 const report=buildJobReport(job);assert.equal(report.filename,"verion-chain_snapshot-"+id+".txt");
 assert.match(report.text,/Block number: 17616856/);assert.match(report.text,/Evidence: Verified at recorded check/);assert.match(report.text,/Payment status: Confirmed/);assert.ok(report.text.includes(job.payment_tx_hash));assert.ok(!report.text.includes("never export"));
});
test("unverified, mismatched digest and pending payment are not misrepresented",()=>{
 const r=buildJobReport({...job,status:"pending",payment_status:null,evidence_result_digest:"a".repeat(64)});
 assert.match(r.text,/Evidence: Not verified for this result/);assert.match(r.text,/Payment status: Not confirmed/);assert.ok(!r.text.includes(job.payment_tx_hash));
 assert.equal(buildJobReport({...job,result:null}),null);assert.equal(buildJobReport({...job,task_type:"unknown"}),null);assert.equal(buildJobReport({...job,id:"../bad"}),null);
 assert.equal(hasJobResult({has_result:false,external_submitted:true}),false);assert.equal(hasVerifiedResult({has_result:true,evidence_status:"not_verified"}),false);
});
test("token supply is exact and nonpayable",()=>{
 const r=buildJobReport({...job,task_type:"token_supply_report",result:{digest,result:{type:"token_supply_report",token:"0x"+"a".repeat(40),name:"Token",symbol:"T",decimals:18,totalSupplyRaw:"999999999999999999999996174",blockNumber:100}}});
 assert.match(r.text,/Total supply: 999999999\.999999999999996174/);assert.match(r.text,/Payment status: Not payable/);
});
test("wallet balance report uses signed net change and ETH amounts",()=>{
 const r=buildJobReport({...job,task_type:"wallet_balance_report",result:{digest,result:{type:"wallet_balance_report",address:"0x"+"1".repeat(40),fromBlock:100,toBlock:200,startBalanceWei:"2000000000000000000",endBalanceWei:"1000000000000000000",netChangeWei:"-1000000000000000000"}}});
 assert.match(r.text,/Starting balance: 2\.0 ETH/);assert.match(r.text,/Net balance change: -1\.0 ETH/);
});

test("security observations export exact proxy evidence without claiming an audit or payment",()=>{const r=buildJobReport({...job,task_type:"contract_security_report",result:{digest,result:{type:"contract_security_report",contract:"0x"+"a".repeat(40),blockNumber:100,runtimeCodeBytes:45,minimalProxyTarget:{address:"0x"+"c".repeat(40),hasCode:true},signals:["exact_erc1167_runtime_pattern"],owner:{status:"reverted"},paused:{status:"value_observed",value:false}}}});assert.match(r.text,/Runtime bytecode \(bytes\): 45/);assert.match(r.text,/exact_erc1167_runtime_pattern/);assert.match(r.text,/Paused getter: false/);assert.match(r.text,/Not a security audit/);assert.match(r.text,/Payment status: Not payable/);});

test("pool report preserves exact ratio, labels liquidity and refuses false payment claims",()=>{const pool={priceStatus:"available",priceNumerator:"1",priceDenominator:"3",activeLiquidityRaw:"123",quoteToken:"0x"+"1".repeat(40),poolId:"0x"+"2".repeat(64)};assert.equal(poolSpot(pool),"0.333333333333");assert.equal(poolSpot({...pool,priceDenominator:"0"}),"Unavailable");assert.equal(poolSpot({...pool,priceStatus:"no_active_liquidity"}),"Unavailable");assert.equal(poolSpot({...pool,priceDenominator:"10000000000000"}),"<0.000000000001");const r=buildJobReport({...job,task_type:"v4_token_launch_report",result:{digest,result:{type:"v4_token_launch_report",reports:[{report:{result:pool,digest}}],status:"launch_window_pools_found"}}});assert.ok(r.text.includes("0.333333333333"));assert.ok(r.text.includes("exact numerator: 1"));assert.ok(r.text.includes("active liquidity (raw, not TVL): 123"));assert.ok(r.text.includes("Payment status: Not payable"));assert.ok(r.text.includes("not an executable quote or USD price"));});

test("volume assignment builds deterministic pool key and enforces pilot interval",()=>{
 const a=c=>"0x"+c.repeat(40),fields={token:a("2"),currency0:a("0"),currency1:a("2"),fee:"8388608",tickSpacing:"200",hooks:a("3"),fromBlock:"100",toBlock:"120"};
 const {task,lines}=volumeAssignment(fields);
 assert.equal(task.pool.token,a("2"));assert.equal(task.pool.blockNumber,120);assert.equal(task.fromBlock,100);assert.match(task.pool.poolId,/^0x[0-9a-f]{64}$/);assert.ok(lines.includes("Pool ID: "+task.pool.poolId));
 assert.throws(()=>volumeAssignment({...fields,toBlock:"350"}),/maximum 250 blocks/);
 assert.throws(()=>volumeAssignment({...fields,fee:"1000001"}),/Invalid pool key/);
 assert.throws(()=>volumeAssignment({...fields,tickSpacing:""}),/integer/);
});
test("volume report distinguishes swap counts, exact units and coverage",()=>{
 const r=buildJobReport({...job,task_type:"v4_swap_volume_report",result:{digest,result:{type:"v4_swap_volume_report",pool:{token:"0x"+"a".repeat(40),blockNumber:120},fromBlock:100,swapCount:3,buySwaps:1,sellSwaps:1,unclassifiedSwaps:1,uniqueTransactions:2,tokenVolumeRaw:"500",tokenDecimals:2,quoteVolumeRaw:"25",quoteDecimals:1,buyQuoteVolumeRaw:"10",sellQuoteVolumeRaw:"15"}}});
 assert.match(r.text,/Total swaps: 3/);assert.match(r.text,/Unique transactions: 2/);assert.match(r.text,/Token volume: 5\.0/);assert.match(r.text,/Quote volume: 2\.5/);assert.match(r.text,/Payment status: Not payable/);assert.ok(r.text.includes("Not USD volume"));
});

test("holder assignment canonicalizes sample and rejects invalid or excessive addresses",()=>{
 const a=c=>"0x"+c.repeat(40);
 const x=holderAssignment(a("a"),"100",a("3")+"\n"+a("2"));
 assert.deepEqual(x.task.addresses,[a("2"),a("3")]);assert.ok(x.lines.includes("Sample addresses: "+a("2")+","+a("3")));
 assert.throws(()=>holderAssignment(a("a"),"100",a("2")+","+a("2")),/distinct addresses/);
 assert.throws(()=>holderAssignment(a("a"),"100",Array.from({length:9},(_,i)=>a(String(i+1))).join(",")),/eight/);
 assert.throws(()=>holderAssignment(a("a"),"1e2",a("2")),/confirmed block/);
});
test("holder report preserves exact balances and scoped supply shares",()=>{
 const a=c=>"0x"+c.repeat(40);
 const r=buildJobReport({...job,task_type:"token_holder_sample_report",result:{digest,result:{type:"token_holder_sample_report",token:a("a"),blockNumber:100,addresses:[a("2")],holders:[{address:a("2"),balanceRaw:"123",shareBps:"123"}],decimals:2,totalSupplyRaw:"10000",sampleBalanceRaw:"123",sampleShareBps:"123",sampleNonzeroAddresses:1}}});
 assert.ok(r.text.includes("Address 1 balance: 1.23"));assert.ok(r.text.includes("Sample share of reported supply (rounded down): 1.23%"));
 assert.ok(r.text.includes("not a global holder count"));assert.ok(r.text.includes("Payment status: Not payable"));
 assert.equal(sharePercent(null),"Unavailable");assert.equal(sharePercent("0"),"0.00%");assert.equal(sharePercent("10001"),"Unavailable");
});

test("intelligence assignment supports optional canonical samples and rejects duplicates",()=>{
 const a=c=>"0x"+c.repeat(40);
 const x=intelligenceAssignment(a("a"),"100",a("3")+" "+a("2"));
 assert.deepEqual(x.task.holderAddresses,[a("2"),a("3")]);
 assert.deepEqual(intelligenceAssignment(a("a"),"100","").task.holderAddresses,[]);
 assert.throws(()=>intelligenceAssignment(a("a"),"100",a("2")+" "+a("2")),/distinct addresses/);
 assert.throws(()=>intelligenceAssignment(a("a"),"100",Array.from({length:9},(_,i)=>a(String(i+1))).join(",")),/eight/);
});
test("intelligence export includes scoped supply evidence and no payment",()=>{
 const r=buildJobReport({...job,task_type:"market_intelligence_report",result:{digest,result:{type:"market_intelligence_report",sections:{supply:{digest,result:{type:"token_supply_report",totalSupplyRaw:"1000",decimals:2}},holders:null,markets:[]},availability:{usdPrice:"not_computed_no_oracle"}}}});
 assert.match(r.text,/supply \/ Total supply: 10\.0/);
 assert.match(r.text,/Payment status: Not payable/);
 assert.match(r.text,/not_computed_no_oracle/);
});

test("forecast assignment validates sampling limits and exports nonpayable historical metrics",()=>{
 const a=c=>"0x"+c.repeat(40),fields={token:a("2"),currency0:a("0"),currency1:a("2"),fee:"8388608",tickSpacing:"200",hooks:a("3"),toBlock:"5000",sampleCount:"16",stepBlocks:"250"};
 const {task,lines}=forecastAssignment(fields);
 assert.equal(task.pool.blockNumber,5000);assert.equal(task.sampleCount,16);
 assert.ok(lines.includes("Settlement: disabled (research trial only)"));
 assert.throws(()=>forecastAssignment({...fields,sampleCount:"17"}),/sampling parameter/);
 assert.throws(()=>forecastAssignment({...fields,stepBlocks:"251"}),/sampling parameter/);
 const r=buildJobReport({...job,task_type:task.type,result:{digest,result:{...task,targetBlock:5250,forecastLogReturnBps:12,backtest:{drift:{maeLogBps:4},baseline:{maeLogBps:5}}}}});
 assert.match(r.text,/Forecast log return \(bps\): 12/);
 assert.match(r.text,/Payment status: Not payable/);
});

test("research settlement labels require explicit server eligibility or recorded native approval",()=>{
 const research={...job,task_type:"token_supply_report",result:{digest,result:{type:"token_supply_report",totalSupplyRaw:"1000",decimals:2}}};
 assert.match(buildJobReport(research).text,/Payment status: Not payable/);
 const eligible={...research,status:"pending",payment_status:null,researchPaymentEligible:true};
 assert.match(buildJobReport(eligible).text,/Payment status: Not confirmed/);
 assert.match(buildJobReport({...research,research_payment_authorized:true}).text,/Payment status: Confirmed/);
 assert.match(buildJobReport({...research,research_payment_authorized:false}).text,/Payment status: Not payable/);
});

import {jobReportSummary} from "./src/job-report.js";
test("full job results must match recorded evidence digest; recent public summaries retain historical evidence status",()=>{
 assert.equal(hasVerifiedResult(job),true);
 assert.equal(hasVerifiedResult({...job,evidence_result_digest:"d".repeat(64)}),false);
 assert.equal(hasVerifiedResult({...job,result:{...job.result,digest:"invalid"}}),false);
 assert.equal(hasVerifiedResult({has_result:true,evidence_status:"verified"}),true);
 const s=jobReportSummary({...job,evidence_result_digest:"d".repeat(64)});
 assert.equal(s.verified,false);
 assert.equal(jobReportSummary({...job,task_type:"unknown"}),null);
 assert.equal(jobReportSummary({...job,result:{...job.result,result:{...job.result.result,type:"wrong"}}}),null);
});
test("market intelligence, forecast, trading and development have structured on-screen summaries",()=>{
 for(const type of ["market_intelligence_report","v4_pool_forecast_report","v4_trading_analysis_report","abi_codec_development"]){
  const j={...job,task_type:type,status:"pending",payment_status:null,result:{digest,result:{type}}};
  const s=jobReportSummary(j);assert.ok(s?.fields.length);assert.ok(s.title);assert.ok(s.note);
 }
});
