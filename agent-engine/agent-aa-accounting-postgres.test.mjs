import test from "node:test";import assert from "node:assert/strict";import pg from "pg";import {readFile} from "node:fs/promises";import {Interface,TypedDataEncoder,id,keccak256,ZeroAddress} from "ethers";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";import {reconcileStoredAgentOperation} from "./agent-aa-accounting.mjs";import {ENTRYPOINT_V08} from "./agent-aa-preflight.mjs";
test("canonical AA success completes job exactly once; failure records gas only",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:3});
 const sender="0x"+"11".repeat(20),router="0x"+"22".repeat(20),vault="0x"+"33".repeat(20),owner="0x"+"44".repeat(20),code="0x6000",pin=keccak256(code),blockHash=id("aa canonical block");
 const types={Voucher:[{name:"jobId",type:"bytes32"},{name:"payer",type:"uint256"},{name:"worker",type:"uint256"},{name:"reward",type:"uint256"},{name:"evidenceDigest",type:"bytes32"},{name:"epoch",type:"uint256"},{name:"deadline",type:"uint256"}]};
 const domain={name:"VERION Settlement Router",version:"1",chainId:4663,verifyingContract:router};
 const signature="0x"+"aa".repeat(65),abi=new Interface(["function executeSession(uint256 epoch,(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline) v,bytes proof)"]);
 const ep=new Interface(["event BeforeExecution()","event UserOperationEvent(bytes32 indexed userOpHash,address indexed sender,address indexed paymaster,uint256 nonce,bool success,uint256 actualGasCost,uint256 actualGasUsed)","function getUserOpHash((address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,bytes signature)) view returns(bytes32)"]);
 const ra=new Interface(["event JobSettled(bytes32 indexed jobId,uint256 indexed payer,uint256 indexed worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,bytes32 voucherDigest)"]),va=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
 const log=(address,a,n,args)=>({address,...a.encodeEventLog(a.getEvent(n),args)});
 try{
  await initializeRobinhoodSchema(pool,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url});
  for(const file of ["agent-aa-attempts.sql","agent-aa-outcomes.sql"])await pool.query(await readFile(new URL("./"+file,import.meta.url),"utf8"));
  for(const success of [true,false]){
   const n=success?1:2,jobId="30000000-0000-4000-8000-00000000000"+n,h=id("op"+n),txHash=id("tx"+n),m={jobId:id("VERION_JOB_V1:"+jobId),payer:"2",worker:"1",reward:"10",evidenceDigest:id("evidence"+n),epoch:"1",deadline:"2000"},digest=TypedDataEncoder.hash(domain,types,m);
   const op={sender,nonce:"0x"+n,callData:abi.encodeFunctionData("executeSession",[1,m,signature]),callGasLimit:"0x10",verificationGasLimit:"0x20",preVerificationGas:"0x10",maxFeePerGas:"0x2",maxPriorityFeePerGas:"0x1",signature};
   await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result) VALUES($1,2,1,10,$2,$3)",[jobId,{type:"chain_snapshot"},{digest:m.evidenceDigest.slice(2),paymentAuthorized:false,result:{blockNumber:80,timestamp:900}}]);
   await pool.query("INSERT INTO nevo_robinhood.router_intents(job_id,payer_agent,worker_agent,reward_wei,owner,router_address,router_code_hash,vault_address,voucher_digest,typed,signature,observed_from_block) VALUES($1,2,1,10,$2,$3,$4,$5,$6,$7,$8,1)",[jobId,owner,router,pin,vault,digest,{domain,types,message:m},signature]);
   await pool.query("INSERT INTO nevo_robinhood.agent_aa_attempts(job_id,sender,nonce,user_op_hash,operation,maximum_gas_wei) VALUES($1,$2,$3,$4,$5,128)",[jobId,sender,n,h,op]);
   const logs=[log(ENTRYPOINT_V08,ep,"BeforeExecution",[]),...(success?[log(vault,va,"NevoPayment",[2,1,10]),log(router,ra,"JobSettled",[m.jobId,2,1,10,m.evidenceDigest,1,digest])]:[]),log(ENTRYPOINT_V08,ep,"UserOperationEvent",[h,sender,ZeroAddress,n,success,100,50])];
   let confirmations=11;
   const provider={getNetwork:async()=>({chainId:4663n}),getBlockNumber:async()=>100+confirmations-1,getBlock:async()=>({hash:blockHash}),getCode:async()=>code,getTransactionReceipt:async()=>({status:1,blockNumber:100,blockHash,logs}),call:async()=>ep.encodeFunctionResult("getUserOpHash",[h])};
   const bundler={send:async method=>method==="eth_chainId"?"0x1237":{receipt:{transactionHash:txHash}}};
   const args={pool,provider,bundler,jobId,accountCodeHash:pin,entryPointCodeHash:pin,vaultCodeHash:pin};
   assert.equal((await reconcileStoredAgentOperation(args)).status,"pending");
   confirmations=12;
   const results=await Promise.all([reconcileStoredAgentOperation(args),reconcileStoredAgentOperation(args)]);
   assert.ok(results.every(r=>r.paymentConfirmed===success&&r.actualGasCostWei==="100"));
   assert.equal((await pool.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[jobId])).rows[0].status,success?"completed":"pending");
   assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1",[jobId])).rows[0].n,success?1:0);
   await assert.rejects(pool.query("DELETE FROM nevo_robinhood.agent_aa_outcomes WHERE job_id=$1",[jobId]),/immutable/);
  }
 }finally{await pool.end();}
});
