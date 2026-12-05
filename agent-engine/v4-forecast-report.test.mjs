import test from "node:test";
import assert from "node:assert/strict";
import {AbiCoder,Interface,keccak256} from "ethers";
import {FORECAST_TASK,forecastFromSamples,logReturnBps,executeForecastReport,verifyForecastReport,evaluateForecastOutcome} from "./v4-forecast-report.mjs";
import {V4_MANAGER,V4_STATE_VIEW} from "./v4-pool-report.mjs";
import {executeJob} from "./worker.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
import {creationMessage} from "./signed-jobs.mjs";
const a=c=>"0x"+c.repeat(40),h=c=>"0x"+c.repeat(64);
const key={currency0:a("0"),currency1:a("2"),fee:8388608,tickSpacing:200,hooks:a("3")};
const poolId=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],Object.values(key)));
const task={type:FORECAST_TASK,pool:{type:"v4_pool_report",...key,token:key.currency0,poolId,blockNumber:120},sampleCount:12,stepBlocks:2};
const abi=new Interface(["function poolManager() view returns(address)","function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)","function getLiquidity(bytes32) view returns(uint128)"]);
function fixture({head=150,flat=false,empty=false}={}){
 const calls=[];
 return {calls,getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>head,getBlock:async n=>({number:n,hash:h("a"),timestamp:1700000000+n}),getCode:async()=>"0x6000",send:async(method,[call,tag])=>{
  assert.equal(method,"eth_call");assert.equal(call.to,V4_STATE_VIEW);
  const n=Number(BigInt(tag)),f=abi.getFunction(call.data.slice(0,10));calls.push(n);
  const sqrt=(2n**96n)*(flat?100n:BigInt(n+100))/100n;
  return abi.encodeFunctionResult(f,f.name==="poolManager"?[V4_MANAGER]:f.name==="getSlot0"?[sqrt,0,0,20000]:[empty?0n:100n]);
 }};
}
test("historical-only samples, rolling origin, direction and repeatable evidence",async()=>{
 const p=fixture(),out=await executeForecastReport(task,p),r=out.result;
 assert.equal(r.samples.length,12);assert.equal(r.samples[0].blockNumber,98);assert.equal(r.targetBlock,122);
 assert.ok(p.calls.every(n=>n<=120));assert.equal(r.backtest.evaluatedPredictions,6);
 assert.equal(r.backtest.rows[0].originBlock,108);assert.equal(r.backtest.rows[0].targetBlock,110);
 assert.ok(r.forecastLogReturnBps>0);assert.equal(r.baselineForecastLogReturnBps,0);
 assert.equal(r.paymentAuthorized,false);assert.deepEqual(await executeJob(task,fixture()),out);
 assert.equal((await verifyForecastReport(task,out,fixture())).state,"evidence_verified");
 const inverse=await executeForecastReport({...task,pool:{...task.pool,token:key.currency1}},fixture());
 assert.equal(inverse.result.forecastLogReturnBps,-r.forecastLogReturnBps);
});
test("future observations cannot influence earlier backtest predictions",async()=>{
 const r=(await executeForecastReport(task,fixture())).result;
 const altered=r.samples.map((s,i)=>i===6?{...s,sqrtPriceX96:String(BigInt(s.sqrtPriceX96)*2n)}:s);
 const replay=forecastFromSamples(altered,true);
 assert.equal(replay.backtest.rows[0].driftLogReturnBps,r.backtest.rows[0].driftLogReturnBps);
 assert.notEqual(replay.backtest.rows[0].actualLogReturnBps,r.backtest.rows[0].actualLogReturnBps);
 assert.equal(logReturnBps(String(2n**96n),String(2n**97n),true),20000*Math.log(2));
});
test("flat price baseline and model both have zero error",async()=>{
 const r=(await executeForecastReport(task,fixture({flat:true}))).result;
 assert.equal(r.forecastLogReturnBps,0);assert.deepEqual(r.backtest.drift,{maeLogBps:0,rmseLogBps:0});assert.deepEqual(r.backtest.baseline,r.backtest.drift);
});
test("outcome requires confirmed target and does not prove precommitment",async()=>{
 const out=await executeForecastReport(task,fixture());
 const outcome=await evaluateForecastOutcome(task,out,fixture());
 assert.equal(outcome.targetBlock,122);assert.equal(outcome.precommitmentVerified,false);assert.ok(outcome.actualLogReturnBps>0);
 await assert.rejects(evaluateForecastOutcome(task,out,fixture({head:131})),/Insufficient confirmations/);
});
test("invalid scope, no liquidity, reorg, modified report and payments rejected",async()=>{
 await assert.rejects(executeForecastReport({...task,sampleCount:11},fixture()),/Invalid forecast task/);
 await assert.rejects(executeForecastReport(task,fixture({empty:true})),/active liquidity/);
 const p=fixture();let i=0;const get=p.getBlock;p.getBlock=async n=>({...await get(n),hash:n===98&&++i>2?h("f"):h("a")});
 await assert.rejects(executeForecastReport(task,p),/Forecast sample block changed/);
 const out=await executeForecastReport(task,fixture());
 await assert.rejects(verifyForecastReport(task,{...out,result:{...out.result,forecastLogReturnBps:999}},fixture()),/evidence mismatch/);
 await assert.rejects(verifyForecastReport(task,{...out,paymentAuthorized:true},fixture()),/Invalid forecast report envelope/);
 assert.throws(()=>assertPayableTask({task}),/Forecast settlement disabled/);
 const body={id:"12345678-1234-4123-8123-123456789abc",payer:"1",worker:"2",rewardWei:"10",expiresAt:1200,task};
 assert.match(creationMessage(body),/Settlement: disabled/);
 assert.throws(()=>creationMessage({...body,task:{...task,sampleCount:17}}),/sixteen samples/);
 assert.throws(()=>creationMessage({...body,task:{...task,pool:{...task.pool,blockNumber:5000},stepBlocks:251}}),/250 blocks/);
 assert.throws(()=>creationMessage({...body,task:{...task,stepBlocks:251}}),/Invalid forecast block range/);
 const reorder=v=>Array.isArray(v)?v.map(reorder):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().reverse().map(k=>[k,reorder(v[k])])):v;
 assert.equal((await verifyForecastReport(task,JSON.parse(JSON.stringify(reorder(out))),fixture())).state,"evidence_verified");
});

