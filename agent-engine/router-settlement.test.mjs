import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,Interface,keccak256,id} from "ethers";
import {routerTypedData,previewRouterSettlement,inspectRouterReceipt,ROUTER_ABI} from "./router-settlement.mjs";
const routerAddress="0x"+"11".repeat(20),vaultAddress="0x"+"22".repeat(20),owner=Wallet.createRandom().address,verifier=Wallet.createRandom(),code="0x6000",routerCodeHash=keccak256(code),jobId="00000000-0000-4000-8000-000000000001",digest="a".repeat(64),deadline=1100;
const job={id:jobId,payer_agent:"1",worker_agent:"2",reward_wei:"1000",status:"pending",created_at:new Date(800000).toISOString(),checked_at:new Date(950000).toISOString(),task:{type:"chain_snapshot"},task_type:"chain_snapshot",result_digest:digest,result:{digest,paymentAuthorized:false,result:{blockNumber:80,timestamp:900}},evidence:{state:"evidence_verified",resultDigest:digest,paymentAuthorized:false,taskType:"chain_snapshot"}};
const abi=new Interface(ROUTER_ABI),vaultAbi=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
async function fixture(){
 const typed=routerTypedData({routerAddress,job,epoch:1n,deadline}),signature=await verifier.signTypedData(typed.domain,typed.types,typed.message),m=typed.message,txHash=id("test transaction"),blockHash=id("block");
 const state={job:structuredClone(job),settled:false,checks:0,blockHash,receipt:{hash:txHash,to:routerAddress,status:1,blockNumber:100,blockHash,confirmations:async()=>12,logs:[{address:routerAddress,...abi.encodeEventLog(abi.getEvent("JobSettled"),[m.jobId,m.payer,m.worker,m.reward,m.evidenceDigest,m.epoch,typed.digest])},{address:vaultAddress,...vaultAbi.encodeEventLog(vaultAbi.getEvent("NevoPayment"),[m.payer,m.worker,m.reward])}]},tx:{hash:txHash,to:routerAddress,chainId:4663n,value:0n,data:abi.encodeFunctionData("settle",[m,signature]),blockNumber:100,blockHash}};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>({number:100,timestamp:1000,hash:state.blockHash}),getCode:async()=>code,getTransaction:async()=>state.tx,getTransactionReceipt:async()=>state.receipt};
 const pool={query:async(sql,args)=>{assert.match(sql,/^SELECT/);for(const s of ["payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals"])assert.ok(sql.includes(s));assert.deepEqual(args,[jobId]);return {rows:state.job?[state.job]:[]};}};
 const contract={vault:async()=>vaultAddress,policy:async()=>({owner,epoch:1n,terms:{verifier:verifier.address,expiresAt:2000n}}),settled:async()=>state.settled,checkVoucher:async()=>{state.checks++;return typed.digest;}};
 const args={pool,provider,routerAddress,routerCodeHash,vaultAddress,jobId,sessionOwner:owner,deadline,signature,contract,verify:async()=>job.evidence};
 return {state,args,typed,signature,txHash,provider};
}
test("typed voucher binds job, evidence, agent, reward, epoch, chain and router",()=>{const t=routerTypedData({routerAddress,job,epoch:1n,deadline});assert.equal(t.message.jobId,id("VERION_JOB_V1:"+jobId));assert.equal(t.domain.chainId,4663);assert.notEqual(t.digest,routerTypedData({routerAddress,job:{...job,reward_wei:"1001"},epoch:1n,deadline}).digest);});
test("read-only preview checks trusted evidence and contract without authorizing payment",async()=>{const f=await fixture(),r=await previewRouterSettlement(f.args);assert.equal(r.status,"router_simulation_passed");assert.equal(r.paymentAuthorized,false);assert.equal(r.broadcast,false);assert.equal(f.state.checks,1);});
test("reject existing settlement, wrong code, owner, invalid verifier or missing evidence",async()=>{for(const change of [f=>f.state.settled=true,f=>f.args.routerCodeHash=id("wrong"),f=>f.args.sessionOwner=verifier.address,f=>f.args.signature="0x",f=>f.state.job=null,f=>f.state.job.result_digest="b".repeat(64),f=>f.args.verify=async()=>({state:"failed"})]){const f=await fixture();change(f);await assert.rejects(previewRouterSettlement(f.args));assert.equal(f.state.checks,0);}});
test("receipt needs exact voucher calldata and both matching canonical events",async()=>{const f=await fixture(),a={provider:f.provider,routerAddress,vaultAddress,typed:f.typed,signature:f.signature,txHash:f.txHash};assert.equal((await inspectRouterReceipt(a)).paymentConfirmed,true);f.state.receipt.confirmations=async()=>11;assert.equal((await inspectRouterReceipt(a)).status,"pending");f.state.receipt.confirmations=async()=>12;f.state.receipt.logs.pop();await assert.rejects(inspectRouterReceipt(a),/events/);});
test("reject altered calldata or reorg even with success status",async()=>{const f=await fixture(),a={provider:f.provider,routerAddress,vaultAddress,typed:f.typed,signature:f.signature,txHash:f.txHash};const data=f.state.tx.data;f.state.tx.data="0x";await assert.rejects(inspectRouterReceipt(a));f.state.tx.data=data;f.state.blockHash=id("reorg");await assert.rejects(inspectRouterReceipt(a));});

test("gas bounty comes only from the exact router event and actual relayer",async()=>{
 const f=await fixture(),a={provider:f.provider,routerAddress,vaultAddress,typed:f.typed,signature:f.signature,txHash:f.txHash},relayer=Wallet.createRandom().address,m=f.typed.message;
 assert.equal((await inspectRouterReceipt(a)).gasBountyWei,"0");
 f.state.tx.from=relayer;f.state.receipt.from=relayer;
 const log={address:routerAddress,...abi.encodeEventLog(abi.getEvent("GasCredited"),[m.jobId,m.payer,relayer,500])};
 f.state.receipt.logs.push(log);assert.equal((await inspectRouterReceipt(a)).gasBountyWei,"500");
 f.state.receipt.logs.push(log);await assert.rejects(inspectRouterReceipt(a),/Ambiguous gas bounty/);f.state.receipt.logs.pop();
 f.state.tx.from=verifier.address;await assert.rejects(inspectRouterReceipt(a),/Gas bounty event mismatch/);
});
