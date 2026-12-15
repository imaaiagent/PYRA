import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {Wallet,Interface,keccak256,id} from "ethers";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {routerTypedData,ROUTER_ABI} from "./router-settlement.mjs";
import {reserveRouterIntent,reconcileRouterIntent,issueRouterIntent} from "./router-intent.mjs";
test("router intent reservation is immutable, excludes legacy paths, confirms exact voucher once in PostgreSQL",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:4});
 const owner=Wallet.createRandom(),verifier=Wallet.createRandom(),router="0x"+"11".repeat(20),vault="0x"+"22".repeat(20),code="0x6000",routerCodeHash=keccak256(code),jobId="10000000-0000-4000-8000-000000001111",listing="10000000-0000-4000-8000-000000001112",digest="b".repeat(64),payer="1981",worker="1982",reward="1000",deadline=1100;
 const task={type:"chain_snapshot"},result={digest,paymentAuthorized:false,result:{blockNumber:80,timestamp:900}},evidence={state:"evidence_verified",resultDigest:digest,paymentAuthorized:false,taskType:"chain_snapshot"};
 const env={ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url,ROUTER_INTENT_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",SETTLEMENT_PAUSED:"true",ROUTER_TEST_JOB_ID:jobId,ROUTER_TEST_PAYER_AGENT_ID:payer,EXTERNAL_AGENT_PILOT_OWNERS:owner.address,ROUTER_ADDRESS:router,ROUTER_CODE_HASH:routerCodeHash,ROBINHOOD_VAULT_ADDRESS:vault};
 const typed=routerTypedData({routerAddress:router,job:{id:jobId,payer_agent:payer,worker_agent:worker,reward_wei:reward,result_digest:digest},epoch:1n,deadline}),signature=await verifier.signTypedData(typed.domain,typed.types,typed.message),m=typed.message;
 const abi=new Interface(ROUTER_ABI),va=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]),txHash=id("router receipt fixture"),blockHash=id("canonical fixture");
 let confirmations=11,hasReceipt=false;
 const tx={hash:txHash,to:router,chainId:4663n,value:0n,data:abi.encodeFunctionData("settle",[m,signature]),blockNumber:100,blockHash};
 const receipt={hash:txHash,to:router,status:1,blockNumber:100,blockHash,confirmations:async()=>confirmations,logs:[{address:router,...abi.encodeEventLog(abi.getEvent("JobSettled"),[m.jobId,m.payer,m.worker,m.reward,m.evidenceDigest,m.epoch,typed.digest])},{address:vault,...va.encodeEventLog(va.getEvent("NevoPayment"),[m.payer,m.worker,m.reward])}]};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>({number:100,timestamp:1000,hash:blockHash}),getCode:async()=>code,getTransaction:async()=>hasReceipt?tx:null,getTransactionReceipt:async()=>hasReceipt?receipt:null};
 const contract={vault:async()=>vault,policy:async()=>({owner:owner.address,epoch:1n,terms:{verifier:verifier.address,expiresAt:2000n}}),settled:async()=>false,checkVoucher:async()=>typed.digest};
 const args={pool,provider,jobId,sessionOwner:owner.address,signature,deadline,env,contract,verify:async()=>evidence};
 try{
 await initializeRobinhoodSchema(pool,env);
 await pool.query("INSERT INTO nevo_robinhood.runtime_profiles(agent_id,owner,config,signature_expiry) VALUES($1,$2,$3,2000)",[payer,owner.address.toLowerCase(),{enabled:true}]);
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[jobId,payer,worker,reward,task,result,new Date(800000)]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence) VALUES($1,'chain_snapshot',$2,$3)",[jobId,digest,evidence]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,$2,$3,'chain_snapshot','matched',now()+interval '1 hour',$4)",[listing,payer,reward,jobId]);
 await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,$2,$3)",[listing,worker,reward]);
 await assert.rejects(reserveRouterIntent({...args,env:{...env,SETTLEMENT_EXECUTION_ENABLED:"true"}}),/disabled/);
 await assert.rejects(issueRouterIntent({...args,issuer:verifier}),/disabled/);
 await pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,status) VALUES($1,4663,$2,1,'prepared')",[jobId,verifier.address.toLowerCase()]);
 await assert.rejects(reserveRouterIntent(args),/Verified unpaid job required/);
 await pool.query("DELETE FROM nevo_robinhood.payment_intents WHERE job_id=$1",[jobId]);
 const a=await Promise.all([reserveRouterIntent(args),reserveRouterIntent(args)]);assert.equal(a[0].voucherDigest,a[1].voucherDigest);assert.equal(a[0].paymentAuthorized,false);
 await assert.rejects(pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,status) VALUES($1,4663,$2,1,'prepared')",[jobId,verifier.address.toLowerCase()]),/reserved for router/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.jobs SET status='approved',approval_signature='legacy' WHERE id=$1",[jobId]),/router job is immutable/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.router_intents SET reward_wei=2 WHERE job_id=$1",[jobId]),/immutable/);
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.router_intents WHERE job_id=$1",[jobId]),/cannot be deleted/);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1",[jobId])).rows[0].n,0);
 const recover=()=>reconcileRouterIntent({pool,provider,jobId,txHash});
 assert.equal((await recover()).status,"pending");hasReceipt=true;assert.equal((await recover()).status,"pending");confirmations=12;
 const recovered=await Promise.all([recover(),recover()]);assert.ok(recovered.every(x=>x.paymentConfirmed));
 assert.equal((await pool.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[jobId])).rows[0].status,"completed");
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1",[jobId])).rows[0].n,1);
 await assert.rejects(reconcileRouterIntent({pool,provider,jobId,txHash:id("wrong")}),/mismatch/);
 // The durable fixture is intentionally retained in this disposable CI database:
 // production intent deletion is forbidden, even after confirmation.
 }finally{await pool.end();}
});
