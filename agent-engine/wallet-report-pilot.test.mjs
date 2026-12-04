import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {creationMessage,createSignedJob} from "./signed-jobs.mjs";
import {approvalMessage} from "./job-api.mjs";
import {walletReportPilotEnabled,walletReportPaymentEnabled,validateReportApproval,validateWalletReportGas} from "./wallet-report-pilot.mjs";
import {executeWalletBalanceReport} from "./wallet-balance-report.mjs";
const payer=Wallet.createRandom(),worker=Wallet.createRandom();
const id="12345678-1234-4123-8123-123456789abc";
const task={type:"wallet_balance_report",address:"0x"+"ab".repeat(20),fromBlock:100,toBlock:120};
const env={WALLET_REPORT_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:payer.address+","+worker.address,WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED:"true",SETTLEMENT_EXECUTION_ENABLED:"true",SETTLEMENT_POLICY_ENABLED:"true",WALLET_REPORT_PAYMENT_JOB_ID:id,WALLET_REPORT_MAX_GAS_WEI:"1000"};
const provider={getNetwork:async()=>({chainId:99901n}),getBlockNumber:async()=>150,getBlock:async n=>{n=n==="latest"?150:n;return {number:n,hash:"0x"+n.toString(16).padStart(64,"0"),timestamp:1700000000+n};},getBalance:async (address,n)=>n===100?1000n:800n};
const vault={agents:async id=>({owner:id==="1"?payer.address:worker.address,balance:10000n})};
const body={id,payer:"1",worker:"2",rewardWei:"10",expiresAt:1200,task};
function store(connected=false){const inserts=[];return {inserts,query:async (sql,args)=>{if(sql.startsWith("SELECT EXISTS"))return {rows:[{connected}]};inserts.push(args);return {rowCount:1};}};}
test("pilot and settlement flags default closed, never grant public access",()=>{
 assert.equal(walletReportPilotEnabled({}),false);assert.equal(walletReportPaymentEnabled({}),false);
 assert.equal(walletReportPaymentEnabled(env,id),true);
 assert.equal(walletReportPaymentEnabled(env,"another"),false);
 assert.equal(walletReportPaymentEnabled({...env,EXTERNAL_AGENT_ACCESS_MODE:"public"},id),false);
 assert.equal(walletReportPaymentEnabled({...env,SETTLEMENT_PAUSED:"true"},id),false);
});
test("signed assignment binds task scope; admits only native pilot participants",async()=>{
 const input={...body,signature:await payer.signMessage(creationMessage(body))};
 const db=store();const result=await createSignedJob(db,vault,provider,input,1000,env);
 assert.equal(result.paymentAuthorized,false);assert.deepEqual(JSON.parse(db.inserts[0][4]),task);
 await assert.rejects(createSignedJob(store(),vault,provider,{...input,task:{...task,toBlock:121}},1000,env),/Invalid owner/);
 await assert.rejects(createSignedJob(store(),vault,provider,input,1000,{}),/pilot access/);
 await assert.rejects(createSignedJob(store(),vault,provider,input,1000,{...env,EXTERNAL_AGENT_PILOT_OWNERS:payer.address}),/pilot access/);
 await assert.rejects(createSignedJob(store(true),vault,provider,input,1000,env),/native worker/);
});
test("manual approval binds result and task and independently rechecks evidence",async()=>{
 const job={id,payer_agent:"1",worker_agent:"2",reward_wei:"10",task,result:await executeWalletBalanceReport(task,provider)};
 const signature=await payer.signMessage(approvalMessage(job));
 await validateReportApproval({job,provider,vault,signature,env,requirePayment:true});
 await assert.rejects(validateReportApproval({job:{...job,reward_wei:"11"},provider,vault,signature,env,requirePayment:true}),/Invalid wallet report approval/);
 await assert.rejects(validateReportApproval({job:{...job,result:{...job.result,result:{...job.result.result,endBalanceWei:"999"}}},provider,vault,signature,env,requirePayment:true}),/evidence mismatch/);
 await assert.rejects(validateReportApproval({job,provider,vault,signature,env:{...env,WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED:"false"},requirePayment:true}),/unavailable/);
 await assert.rejects(validateReportApproval({job,provider,vault,signature:await worker.signMessage(approvalMessage(job)),env,requirePayment:true}),/Invalid wallet report approval/);
});
test("gas ceiling and operator balance enforced",async()=>{
 const tx={gasLimit:10n,gasPrice:10n};
 await validateWalletReportGas({provider,operator:payer.address,tx,env});
 await assert.rejects(validateWalletReportGas({provider,operator:payer.address,tx:{...tx,gasLimit:101n},env}),/gas exceeds/);
 await assert.rejects(validateWalletReportGas({provider:{getBalance:async()=>99n},operator:payer.address,tx,env}),/gas exceeds/);
});
