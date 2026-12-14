import test from "node:test";
import assert from "node:assert/strict";
import {settlementRejectionReason,autonomousApprovalEnabled,approveSettlement,runSettlementApprovals} from "./settlement-approval.mjs";
test("settlement diagnostic maps known refusals without raw RPC data",()=>{
 for(const [message,reason] of [["Settlement budget exceeded","budget_exceeded"],["Settlement disabled or expired","consent_disabled_or_expired"],["External result binding mismatch","result_binding_mismatch"],["Operator gas insufficient","operator_gas_insufficient"],["Canonical block mismatch","canonical_block_mismatch"]])assert.equal(settlementRejectionReason(Error(message)),reason);
 assert.equal(settlementRejectionReason({message:"sensitive RPC payload",code:"CALL_EXCEPTION"}),"contract_call_reverted");
 assert.equal(settlementRejectionReason({message:"sensitive endpoint",code:"TIMEOUT"}),"rpc_unavailable");
 assert.equal(settlementRejectionReason(Error("secret value")),"unknown");
});

const enabled={ROBINHOOD_SETTLEMENT_RELEASE:"true",SETTLEMENT_AUTO_APPROVAL_ENABLED:"true",SETTLEMENT_EXECUTION_ENABLED:"true",SETTLEMENT_POLICY_ENABLED:"true",SETTLEMENT_PAUSED:"false",EXTERNAL_AGENT_ACCESS_MODE:"pilot"};
test("autonomous approval requires every explicit release and policy flag",()=>{assert.equal(autonomousApprovalEnabled(enabled),true);for(const key of Object.keys(enabled)){const env={...enabled};delete env[key];assert.equal(autonomousApprovalEnabled(env),false,key);}assert.equal(autonomousApprovalEnabled({...enabled,NATIVE_SETTLEMENT_EXECUTION_ENABLED:"true"}),false);assert.equal(autonomousApprovalEnabled({...enabled,LOCAL_SETTLEMENT_PILOT_ENABLED:"true"}),false);});
test("disabled automatic approval does not access database or RPC",async()=>{assert.equal(await approveSettlement({env:{}}),false);assert.equal(await runSettlementApprovals({env:{}}),0);});
test("auto approval queue excludes jobs reserved for native or local settlement",async()=>{const pool={query:async sql=>{assert.match(sql,/NOT EXISTS\(SELECT 1 FROM nevo_robinhood.native_settlement_reservations/);assert.match(sql,/NOT EXISTS\(SELECT 1 FROM nevo_robinhood.local_settlement_attempts/);return {rows:[]};}};assert.equal(await runSettlementApprovals({pool,env:enabled}),0);});

import {settlementExecutionEnabled,revalidateSettlement} from "./settlement-execution.mjs";
test("delegated execution fails closed with missing release, pause or policy flags",async()=>{assert.equal(settlementExecutionEnabled(enabled),true);for(const key of Object.keys(enabled).filter(k=>k!=="SETTLEMENT_AUTO_APPROVAL_ENABLED")){const env={...enabled};delete env[key];assert.equal(settlementExecutionEnabled(env),false,key);await assert.rejects(revalidateSettlement({env}),/execution unavailable/);}for(const flags of [{LOCAL_SETTLEMENT_PILOT_ENABLED:"true"},{NATIVE_SETTLEMENT_EXECUTION_ENABLED:"true"},{SETTLEMENT_PAUSED:"true"}]){const env={...enabled,...flags};assert.equal(settlementExecutionEnabled(env),false);await assert.rejects(revalidateSettlement({env}),/execution unavailable/);}});
test("turning off auto-approval does not itself revoke existing delegated reservations",()=>{const env={...enabled,SETTLEMENT_AUTO_APPROVAL_ENABLED:"false"};assert.equal(autonomousApprovalEnabled(env),false);assert.equal(settlementExecutionEnabled(env),true);});

import {settlementDryRunEnabled,previewAutonomousSettlement} from "./settlement-approval.mjs";
import {Wallet} from "ethers";
import {createHash} from "node:crypto";
import {settlementPolicyMessage} from "./settlement-policy.mjs";
const dryEnv={SETTLEMENT_DRY_RUN_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot"};
test("dry run is disabled when any execution or approval gate is released",async()=>{assert.equal(settlementDryRunEnabled(dryEnv),true);for(const key of ["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_EXECUTION_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED"]){const env={...dryEnv,[key]:"true"};assert.equal(settlementDryRunEnabled(env),false);assert.deepEqual(await previewAutonomousSettlement({env}),{status:"disabled",agents:[]});}});
async function dryFixture(){
 const owner=Wallet.createRandom(),operator=Wallet.createRandom().address,now=Math.floor(Date.now()/1000),agentId="2",id="job";
 const policy={agentId,operator,enabled:true,maxPaymentWei:"1000",dailyBudgetWei:"2000",totalBudgetWei:"3000",maxGasWei:"100",validUntil:now+600,nonce:now};
 const s={owner:owner.address.toLowerCase(),policy,signature:await owner.signMessage(settlementPolicyMessage(policy)),nonce:now,authorized_at:new Date((now-60)*1000),runtime_enabled:"true"};
 const block={type:"chain_snapshot",chainId:4663,blockNumber:100,blockHash:"0x"+"a".repeat(64),timestamp:now-20},result_text=JSON.stringify(block),digest=createHash("sha256").update(result_text).digest("hex");
 const job={id,payer_agent:agentId,worker_agent:"1",reward_wei:"1000",status:"pending",task:{type:"chain_snapshot"},marketplaceMatched:true,created_at:new Date((now-30)*1000),result:{digest,result:block,paymentAuthorized:false}};
 const proposal={job_id:id,worker_agent:"1",result_text,result_digest:digest,created_at:new Date((now-10)*1000)};
 const calls=[],state={s,job,proposal,staticCalls:0};
 const client={release(){},query:async(sql)=>{calls.push(sql);assert.doesNotMatch(sql,/FOR UPDATE|INSERT INTO|UPDATE nevo_|DELETE FROM|COMMIT/);if(sql.startsWith("SELECT s.*"))return {rows:state.s?[state.s]:[]};if(sql.startsWith("SELECT j.id"))return {rows:state.job?[{id}]:[]};if(sql.startsWith("SELECT j.*"))return {rows:[state.job]};if(sql.startsWith("SELECT * FROM nevo_robinhood.external_job_proposals"))return {rows:[state.proposal]};if(sql.startsWith("SELECT COALESCE"))return {rows:[{dailyWei:"0",totalWei:"0"}]};return {rows:[]};}};
 const args={env:{...dryEnv,EXTERNAL_AGENT_PILOT_OWNERS:owner.address},operatorAddresses:new Map([[agentId,operator]]),pool:{connect:async()=>client},provider:{getNetwork:async()=>({chainId:4663n}),getBlock:async n=>n==="latest"?{number:120}:{number:100,hash:block.blockHash,timestamp:block.timestamp},getFeeData:async()=>({gasPrice:1n}),getBalance:async()=>1000n},vault:{agents:async()=>({owner:owner.address,operator,balance:10000n,maxPayment:1000n,dailyLimit:2000n})},paymentContract:{pay:{estimateGas:async()=>50n,staticCall:async()=>{state.staticCalls++;}}}};
 return {args,state,calls};
}
test("eligible dry run uses real consent and evidence checks, static call and read-only rollback",async()=>{const f=await dryFixture();const r=await previewAutonomousSettlement(f.args);assert.deepEqual(r,{status:"checked",agents:[{agentId:"2",status:"eligible"}],paymentAuthorized:false,paymentExecuted:false});assert.equal(f.state.staticCalls,1);assert.equal(f.calls[0],"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");assert.equal(f.calls.at(-1),"ROLLBACK");});
test("dry run diagnoses missing policy, no candidate, invalid evidence and gas cap",async()=>{for(const [change,status] of [[f=>f.state.s=null,"no_policy"],[f=>f.state.job=null,"no_candidate"],[f=>f.state.job.result.digest="bad","result_binding_mismatch"],[f=>f.args.paymentContract.pay.estimateGas=async()=>101n,"budget_exceeded"]]){const f=await dryFixture();change(f);assert.equal((await previewAutonomousSettlement(f.args)).agents[0].status,status);assert.equal(f.state.staticCalls,0);assert.equal(f.calls.at(-1),"ROLLBACK");}});
