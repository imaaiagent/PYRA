import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {createHash} from "node:crypto";
import {previewNativeAutonomous} from "./native-autonomous-preview.mjs";
function fixture(){
 const owner=Wallet.createRandom().address,operator=Wallet.createRandom().address,worker=Wallet.createRandom().address,now=Math.floor(Date.now()/1000),id="12345678-1234-4234-8234-123456789abc";
 const result={type:"chain_snapshot",chainId:4663,blockNumber:100,blockHash:"0x"+"ab".repeat(32),timestamp:now-10},digest=createHash("sha256").update(JSON.stringify(result)).digest("hex");
 const evidence={state:"evidence_verified",taskType:"chain_snapshot",resultDigest:digest,paymentAuthorized:false},out={result,digest,paymentAuthorized:false};
 const native={job_id:id,created_at:new Date((now-20)*1000),checked_at:new Date((now-5)*1000),result:out};
 const agent={owner,operator,balance:10000n,maxPayment:1000n,dailyLimit:3000n,day:BigInt(Math.floor(now/86400)),spent:0n};
 const j={id,payer_agent:"2",worker_agent:"1",reward_wei:"1000",task:{type:"chain_snapshot"},result:out,status:"pending",task_type:"chain_snapshot",result_digest:digest,evidence,matched:true};
 const state={j,busy:false,daily:"0",total:"0",staticCalls:0,head:120};
 const c={query:async(sql)=>{assert.match(sql,/^SELECT /);if(sql.startsWith("SELECT j.id,j.payer_agent"))return {rows:[state.j]};if(sql.startsWith("SELECT count"))return {rows:[{paid:0,total:"0"}]};if(sql.startsWith("SELECT (EXISTS"))return {rows:[{busy:state.busy}]};if(sql.startsWith("SELECT COALESCE"))return {rows:[{daily:state.daily,total:state.total}]};throw Error("Unexpected SQL");}};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async n=>n==="latest"?{number:state.head,timestamp:now}:{number:100,hash:result.blockHash,timestamp:result.timestamp},getBalance:async()=>1000n,getFeeData:async()=>({gasPrice:1n})};
 const args={c,provider,vault:{agents:async id=>id==="2"?agent:{owner:worker}},native,s:{owner:owner.toLowerCase(),authorized_at:new Date((now-30)*1000),nonce:now,policy:{maxPaymentWei:"1000",dailyBudgetWei:"1000",totalBudgetWei:"1000",maxGasWei:"100",validUntil:now+600}},agent,agentId:"2",operator,env:{EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner+","+worker},paymentContract:{pay:{estimateGas:async()=>50n,staticCall:async()=>{state.staticCalls++;}}}};
 return {args,state};
}
test("native preview rechecks real registry evidence and simulates without writes",async()=>{const f=fixture();assert.deepEqual(await previewNativeAutonomous(f.args),{status:"native_simulation_passed",confirmations:21});assert.equal(f.state.staticCalls,1);});
test("native preview blocks missing evidence, unmatched jobs, insufficient confirmations and unresolved operator",async()=>{for(const [change,status] of [[f=>f.state.j.evidence=null,"native_preflight_blocked"],[f=>f.state.j.matched=false,"native_preflight_blocked"],[f=>f.state.head=110,"native_preflight_blocked"],[f=>f.state.busy=true,"native_operator_unresolved"]]){const f=fixture();change(f);assert.equal((await previewNativeAutonomous(f.args)).status,status);assert.equal(f.state.staticCalls,0);}});
test("native preview rejects old jobs, daily and total exhaustion, gas cap and mismatched evidence",async()=>{for(const change of [f=>f.args.s.authorized_at=new Date(),f=>f.state.daily="1",f=>f.state.total="1",f=>f.args.agent.spent=1n,f=>f.args.paymentContract.pay.estimateGas=async()=>101n,f=>f.args.native.checked_at=new Date(0)]){const f=fixture();change(f);await assert.rejects(previewNativeAutonomous(f.args));assert.equal(f.state.staticCalls,0);}});
