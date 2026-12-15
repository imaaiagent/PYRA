import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {Wallet,Interface,Transaction} from "ethers";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {nativeApprovalMessage} from "./native-settlement-approval.mjs";
import {reserveNativeApproval} from "./native-settlement-reservation.mjs";
import {stageNativePayment} from "./native-settlement-stage.mjs";
import {recoverNativePayment} from "./native-settlement-recovery.mjs";
test("native consent through confirmed settlement with real PostgreSQL and simulated chain",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;assert.ok(url);
 const pool=new pg.Pool({connectionString:url,max:4});
 const owner=Wallet.createRandom(),signer=Wallet.createRandom(),vaultAddress=process.env.ROBINHOOD_VAULT_ADDRESS,jobId="10000000-0000-4000-8000-000000000001",digest="a".repeat(64),rewardWei="10000000000000";
 const now=Math.floor(Date.now()/1000),approval={jobId,payerAgent:"2",workerAgent:"1",rewardWei,resultDigest:digest,owner:owner.address,operator:signer.address,vault:vaultAddress,validUntil:now+600};
 const signature=await owner.signMessage(nativeApprovalMessage(approval));
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true",NATIVE_SETTLEMENT_RESERVATION_ENABLED:"true",ROBINHOOD_SETTLEMENT_RELEASE:"true",NATIVE_SETTLEMENT_EXECUTION_ENABLED:"true",SETTLEMENT_PAUSED:"false",EXTERNAL_AGENT_ACCESS_MODE:"pilot",NATIVE_SETTLEMENT_MAX_GAS_WEI:"100000"};
 const agent={owner:owner.address,operator:signer.address};
 const vault={agents:async()=>agent};
 const preview=async()=>({...approval,checksPassed:true,evidenceVerified:true,confirmations:12,paymentAuthorized:false,paymentExecutionEnabled:false});
 let broadcasts=0,known=false,confirmed=false,preparations=0;const conflictJob="10000000-0000-4000-8000-000000000003";
 const provider={getNetwork:async()=>({chainId:4663n}),getTransactionCount:async()=>0,getBalance:async()=>100000n,getTransaction:async()=>known?{}:null,broadcastTransaction:async()=>{broadcasts++;known=true;},getTransactionReceipt:async()=>({confirmations:async()=>12})};
 const abi=new Interface(["function pay(uint256,uint256,uint256)"]);
 const prepare=async({nonce})=>{preparations++;const raw=await signer.signTransaction({chainId:4663,nonce,to:vaultAddress,value:0,data:abi.encodeFunctionData("pay",[2,1,rewardWei]),gasLimit:50000,gasPrice:1,type:0});return {raw,hash:Transaction.from(raw).hash};};
 const common={pool,provider,vault,vaultAddress,env,jobId,preview,clock:()=>now};
 try{
 await initializeRobinhoodSchema(pool,env);
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result) VALUES($1,2,1,$2,$3,$4)",[jobId,rewardWei,JSON.stringify({type:"chain_snapshot"}),JSON.stringify({digest})]);
 const consent={...common,sessionOwner:owner.address,approval,signature};
 const outcomes=await Promise.allSettled([reserveNativeApproval(consent),reserveNativeApproval(consent)]);
 assert.equal(outcomes.filter(x=>x.status==="fulfilled").length,1);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.payment_intents WHERE job_id=$1",[jobId])).rows[0].n,0);
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,3,1,$2,$3)",[conflictJob,rewardWei,JSON.stringify({type:"chain_snapshot"})]);
 await pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,status) VALUES($1,4663,$2,0,'prepared')",[conflictJob,signer.address.toLowerCase()]);
 await assert.rejects(stageNativePayment({...common,signer,prepare}),/Cross-agent operator conflict/);assert.equal(preparations,0);
 await pool.query("DELETE FROM nevo_robinhood.payment_intents WHERE job_id=$1",[conflictJob]);
 const stages=await Promise.allSettled([stageNativePayment({...common,signer,prepare}),stageNativePayment({...common,signer,prepare})]);
 assert.equal(stages.filter(x=>x.status==="fulfilled").length,1);assert.equal(preparations,1);
 assert.equal(broadcasts,0);
 const recovery={...common,reconcile:async()=>({status:confirmed?"confirmed":"uncertain"})};
 await recoverNativePayment({...recovery,env:{...env,SETTLEMENT_PAUSED:"true"}});assert.equal(broadcasts,0);
 await recoverNativePayment(recovery);await recoverNativePayment(recovery);assert.equal(broadcasts,1);
 confirmed=true;
 await recoverNativePayment(recovery);await recoverNativePayment(recovery);
 const {rows:[result]}=await pool.query("SELECT j.status AS job,p.status AS payment FROM nevo_robinhood.jobs j JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id WHERE j.id=$1",[jobId]);
 assert.deepEqual(result,{job:"completed",payment:"confirmed"});assert.equal(broadcasts,1);
 }finally{await pool.query("DELETE FROM nevo_robinhood.payment_intents WHERE job_id=$1",[conflictJob]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.jobs WHERE id=$1",[conflictJob]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.payment_intents WHERE job_id=$1",[jobId]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.native_settlement_reservations WHERE job_id=$1",[jobId]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.jobs WHERE id=$1",[jobId]).catch(()=>{});await pool.end();}
});

import {reconcileLocalAttempt} from "./local-settlement-attempt.mjs";
test("same-nonce recovery reconciles original mined hash after replacement was observed",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;assert.ok(url);const pool=new pg.Pool({connectionString:url,max:2});
 const owner=Wallet.createRandom(),operator=Wallet.createRandom().address,vaultAddress=process.env.ROBINHOOD_VAULT_ADDRESS,jobId="10000000-0000-4000-8000-000000000002",digest="b".repeat(64),rewardWei="10000000000000",original="0x"+"aa".repeat(32),replacement="0x"+"bb".repeat(32);
 const now=Math.floor(Date.now()/1000),approval={jobId,payerAgent:"2",workerAgent:"1",rewardWei,resultDigest:digest,owner:owner.address,operator,vault:vaultAddress,validUntil:now+600};
 const signature=await owner.signMessage(nativeApprovalMessage(approval));
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true",NATIVE_SETTLEMENT_RESERVATION_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot"};
 const vault={agents:async()=>({owner:owner.address,operator})};
 const preview=async()=>({...approval,checksPassed:true,evidenceVerified:true,confirmations:12,paymentAuthorized:false,paymentExecutionEnabled:false});
 const provider={getTransaction:async()=>({nonce:0})};
 try{await initializeRobinhoodSchema(pool,env);await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result) VALUES($1,2,1,$2,$3,$4)",[jobId,rewardWei,JSON.stringify({type:"chain_snapshot"}),JSON.stringify({digest})]);await reserveNativeApproval({pool,provider,vault,vaultAddress,env,jobId,sessionOwner:owner.address,approval,signature,preview,clock:()=>now});
 await pool.query("INSERT INTO nevo_robinhood.local_settlement_attempts(job_id,operator_address,nonce,attempt_block,attempt_timestamp,max_gas_wei,tx_hash,state,recovery_hash) VALUES($1,$2,0,100,$3,100000,$4,'submitted',$5)",[jobId,operator.toLowerCase(),now,replacement,original]);
 const args={pool,provider,vault,jobId,sessionOwner:owner.address,hash:original};
 await reconcileLocalAttempt({...args,inspect:async()=>({status:"pending",paymentConfirmed:false})});
 assert.equal((await pool.query("SELECT tx_hash FROM nevo_robinhood.local_settlement_attempts WHERE job_id=$1",[jobId])).rows[0].tx_hash,replacement);
 await reconcileLocalAttempt({...args,inspect:async()=>({status:"confirmed",paymentConfirmed:true,hash:original})});
 const {rows:[row]}=await pool.query("SELECT j.status,a.state,a.tx_hash FROM nevo_robinhood.jobs j JOIN nevo_robinhood.local_settlement_attempts a ON j.id=a.job_id WHERE j.id=$1",[jobId]);assert.deepEqual(row,{status:"completed",state:"confirmed",tx_hash:original});
 await assert.rejects(reconcileLocalAttempt({...args,hash:replacement}),/bound to another transaction/);
 }finally{await pool.query("DELETE FROM nevo_robinhood.local_settlement_attempts WHERE job_id=$1",[jobId]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.native_settlement_reservations WHERE job_id=$1",[jobId]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.jobs WHERE id=$1",[jobId]).catch(()=>{});await pool.end();}
});
