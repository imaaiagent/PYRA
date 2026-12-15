import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {nativeAutonomousTarget,validateNativeAutonomousExecution} from "./native-autonomous-execution.mjs";
import {settlementPolicyMessage} from "./settlement-policy.mjs";
import {createHash} from "node:crypto";
const id="12345678-1234-4234-8234-123456789abc",agentId="2";
const release={NATIVE_AUTONOMOUS_EXECUTION_ENABLED:"true",ROBINHOOD_SETTLEMENT_RELEASE:"true",SETTLEMENT_EXECUTION_ENABLED:"true",SETTLEMENT_POLICY_ENABLED:"true",SETTLEMENT_PAUSED:"false",EXTERNAL_AGENT_ACCESS_MODE:"pilot",NATIVE_AUTONOMOUS_TEST_JOB_ID:id,NATIVE_AUTONOMOUS_PAYER_AGENT_ID:agentId};
test("native autonomous execution requires every release flag and exact job and payer",()=>{assert.equal(nativeAutonomousTarget(release,id,agentId),true);for(const k of Object.keys(release)){const env={...release};delete env[k];assert.equal(nativeAutonomousTarget(env,id,agentId),false,k);}for(const k of ["LOCAL_SETTLEMENT_PILOT_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED"])assert.equal(nativeAutonomousTarget({...release,[k]:"true"},id,agentId),false);assert.equal(nativeAutonomousTarget(release,id,"1"),false);assert.equal(nativeAutonomousTarget(release,"other",agentId),false);});
async function fixture(reserved=false){
 const owner=Wallet.createRandom(),operator=Wallet.createRandom().address,worker=Wallet.createRandom().address,now=Math.floor(Date.now()/1000);
 const policy={agentId,operator,enabled:true,maxPaymentWei:"1000",dailyBudgetWei:"1000",totalBudgetWei:"1000",maxGasWei:"100",validUntil:now+600,nonce:now};
 const s={owner:owner.address.toLowerCase(),policy,signature:await owner.signMessage(settlementPolicyMessage(policy)),nonce:now,authorized_at:new Date((now-30)*1000)};
 const result={type:"chain_snapshot",chainId:4663,blockNumber:100,blockHash:"0x"+"ab".repeat(32),timestamp:now-10},digest=createHash("sha256").update(JSON.stringify(result)).digest("hex"),out={result,digest,paymentAuthorized:false};
 const native={job_id:id,created_at:new Date((now-20)*1000),checked_at:new Date((now-5)*1000),result:out};
 const agent={owner:owner.address,operator,balance:10000n,maxPayment:1000n,dailyLimit:3000n,day:BigInt(Math.floor(now/86400)),spent:0n};
 const job={id,payer_agent:agentId,worker_agent:"1",reward_wei:"1000",task:{type:"chain_snapshot"},result:out,status:reserved?"approved":"pending",task_type:"chain_snapshot",result_digest:digest,evidence:{state:"evidence_verified",taskType:"chain_snapshot",resultDigest:digest,paymentAuthorized:false},matched:true,payment_status:reserved?"signed":null};
 const state={native,job,busy:false,staticCalls:0,calls:[]};
 const c={query:async(sql,args)=>{state.calls.push(sql);assert.match(sql,/^SELECT /);if(sql.startsWith("SELECT n.job_id"))return {rows:state.native?[state.native]:[]};if(sql.startsWith("SELECT j.id,j.payer_agent"))return {rows:[job]};if(sql.startsWith("SELECT count")){assert.equal(args[1],reserved?id:null);return {rows:[{paid:0,total:"0"}]};}if(sql.startsWith("SELECT (EXISTS")){assert.equal(args[1],reserved?id:null);return {rows:[{busy:state.busy}]};}if(sql.startsWith("SELECT COALESCE"))return {rows:[{daily:"0",total:"0"}]};throw Error("Unexpected SQL");}};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async n=>n==="latest"?{number:120,timestamp:now}:{number:100,hash:result.blockHash,timestamp:result.timestamp},getBalance:async()=>1000n,getFeeData:async()=>({gasPrice:1n})};
 return {state,args:{c,provider,vault:{agents:async id=>id===agentId?agent:{owner:worker}},job,s,agent,operator,env:{...release,EXTERNAL_AGENT_PILOT_OWNERS:owner.address+","+worker},reserved,paymentContract:{pay:{estimateGas:async()=>50n,staticCall:async()=>{state.staticCalls++;}}}}};
}
test("native approval and reserved execution independently recheck evidence and real owner signature",async()=>{for(const reserved of [false,true]){const f=await fixture(reserved);assert.equal((await validateNativeAutonomousExecution(f.args)).native,true);assert.equal(f.state.staticCalls,1);}});
test("native release fails before simulation on revoked consent, changed signature, missing evidence or competing payment",async()=>{for(const change of [f=>f.args.env.SETTLEMENT_PAUSED="true",f=>f.args.s.policy.enabled=false,f=>f.args.s.policy.totalBudgetWei="2000",f=>f.state.native=null,f=>f.state.busy=true,f=>f.args.job.approval_signature="unexpected"]){const f=await fixture();change(f);await assert.rejects(validateNativeAutonomousExecution(f.args));assert.equal(f.state.staticCalls,0);}});
