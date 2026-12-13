import {assertMigrationPaymentsDisabled} from "./robinhood-runtime.mjs";
import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {RESEARCH_PAYMENT_TYPES,researchPaymentEnabled} from "./research-settlement-pilot.mjs";
import {walletReportPaymentEnabled} from "./wallet-report-pilot.mjs";
import {loadSettlementOperatorsFromEnv} from "./settlement-operators.mjs";
import pg from "pg";
import { JsonRpcProvider, Wallet } from "ethers";
import { stagePayment, recoverPayment } from "./payment-store.mjs";
import { settlementExecutionEnabled } from "./settlement-execution.mjs";
import { setTimeout as delay } from "node:timers/promises";
if (!process.env.ROBINHOOD_DATABASE_URL) throw Error("DATABASE_URL required");
if(process.env.ROBINHOOD_SETTLEMENT_RELEASE!=="true")assertMigrationPaymentsDisabled();
const enabled=false;
const delegated=process.env.ROBINHOOD_SETTLEMENT_RELEASE==="true"&&settlementExecutionEnabled(process.env);
const testJob=process.env.PAYMENT_TEST_JOB_ID;
const researchJob=delegated&&process.env.RESEARCH_MANUAL_SETTLEMENT_ENABLED==="true"?process.env.RESEARCH_PAYMENT_JOB_ID:null;
const reportJob=delegated&&walletReportPaymentEnabled(process.env)?process.env.WALLET_REPORT_PAYMENT_JOB_ID:null;
if(enabled&&delegated)throw Error("Choose exactly one payment execution mode");
if(enabled&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(testJob||""))throw Error("Explicit test job required");
const pool=new pg.Pool({connectionString:process.env.ROBINHOOD_DATABASE_URL,max:2});
const provider=new JsonRpcProvider(robinhoodRpcUrl());
let stop=false;
for(const s of ["SIGINT","SIGTERM"])process.on(s,()=>{stop=true;});
try{
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const signer=enabled?new Wallet(process.env.OPERATOR_PRIVATE_KEY,provider):null;
 if(enabled&&signer.address.toLowerCase()!=="0x614d46db9e4799d93e22a6c8b4b199294ed8b936")throw Error("Wrong test operator");
 let operators=new Map();
 if(delegated){
 try{operators=loadSettlementOperatorsFromEnv(process.env,provider);}
 catch(e){console.error("Pilot signer configuration rejected; read-only recovery:",e.message); }
 }
 console.log(delegated&&operators.size>0?"Pilot settlement execution enabled":enabled?"Test payment execution enabled":"Read-only payment monitoring");
 while(!stop){
 try{
 const {rows}=await pool.query("SELECT j.id,j.payer_agent::text,j.approval_signature IS NOT NULL AS manual,j.task->>'type' AS task_type,j.task,j.reward_wei::text,p.status AS payment_status FROM nevo_robinhood.jobs j LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id WHERE j.status='approved' AND ($1::uuid IS NULL OR (j.id=$1::uuid AND j.payer_agent=1 AND j.worker_agent=2 AND j.reward_wei=100000000000000)) AND (p.status IN ('signed','submitted','uncertain') OR (p.status IS NULL AND (($2::boolean AND j.approval_signature IS NOT NULL) OR ($3::boolean AND j.approval_signature IS NULL AND j.payer_agent=ANY($4::numeric[])) OR ($5::uuid IS NOT NULL AND j.id=$5::uuid AND j.task->>'type'='wallet_balance_report' AND j.approval_signature IS NOT NULL AND j.payer_agent=ANY($4::numeric[])) OR ($6::uuid IS NOT NULL AND j.id=$6::uuid AND j.approval_signature IS NOT NULL AND j.payer_agent=ANY($4::numeric[]))))) ORDER BY CASE WHEN p.status IS NOT NULL THEN 0 ELSE 1 END,j.created_at LIMIT 20",[enabled?testJob:null,enabled,delegated,[...operators.keys()],reportJob,researchJob]);
 for(const job of rows){
 if(stop)break;
 try{
 const authorizedSigner=RESEARCH_PAYMENT_TYPES.includes(job.task_type)?(job.manual&&delegated&&researchPaymentEnabled(job,process.env)?operators.get(job.payer_agent):null):job.task_type==="wallet_balance_report"?(job.manual&&job.id===reportJob?operators.get(job.payer_agent):null):job.manual?(enabled?signer:null):(delegated?operators.get(job.payer_agent):null);
 if(!job.payment_status){if(!authorizedSigner)continue;await stagePayment(pool,provider,authorizedSigner,job.id,{delegated:!job.manual,env:process.env});}
 await recoverPayment(pool,provider,job.id,{broadcast:Boolean(authorizedSigner)&&!stop,delegated:!job.manual,env:process.env});
 }catch(e){console.error("Payment job error",job.id,e.code||e.name);}
 }
 }catch(e){console.error("Payment queue error",e.code||e.name);}
 await delay(10000);
 }
}finally{provider.destroy();await pool.end();}
