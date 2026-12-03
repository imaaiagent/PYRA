import pg from "pg";
import { JsonRpcProvider, Wallet } from "ethers";
import { stagePayment, recoverPayment } from "./payment-store.mjs";
import { settlementExecutionEnabled } from "./settlement-execution.mjs";
import { setTimeout as delay } from "node:timers/promises";
if (!process.env.DATABASE_URL) throw Error("DATABASE_URL required");
const enabled=process.env.PAYMENT_EXECUTION_ENABLED==="true";
const delegated=settlementExecutionEnabled(process.env);
const testJob=process.env.PAYMENT_TEST_JOB_ID;
if(enabled&&delegated)throw Error("Choose exactly one payment execution mode");
if(enabled&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(testJob||""))throw Error("Explicit test job required");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
const provider=new JsonRpcProvider("https://rpc.elysium.kinetiq.xyz");
let stop=false;
for(const s of ["SIGINT","SIGTERM"])process.on(s,()=>{stop=true;});
try{
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const signer=enabled?new Wallet(process.env.OPERATOR_PRIVATE_KEY,provider):null;
 if(enabled&&signer.address.toLowerCase()!=="0x614d46db9e4799d93e22a6c8b4b199294ed8b936")throw Error("Wrong test operator");
 const operators=new Map();
 if(delegated){
 const configured=JSON.parse(process.env.SETTLEMENT_OPERATOR_KEYS_JSON||"{}");
 if(!configured||Array.isArray(configured)||typeof configured!=="object"||Object.keys(configured).length<1||Object.keys(configured).length>10)throw Error("Explicit pilot operator keys required");
 for(const [id,key] of Object.entries(configured)){
 if(!/^[1-9][0-9]{0,77}$/.test(id)||BigInt(id)>=2n**256n||typeof key!=="string"||!/^0x[0-9a-fA-F]{64}$/.test(key))throw Error("Invalid pilot operator configuration");
 operators.set(id,new Wallet(key,provider));
 }
 }
 console.log(delegated?"Pilot settlement execution enabled":enabled?"Test payment execution enabled":"Read-only payment monitoring");
 while(!stop){
 try{
 const {rows}=await pool.query("SELECT j.id,j.payer_agent::text,j.approval_signature IS NOT NULL AS manual,p.status AS payment_status FROM nevo_engine.jobs j LEFT JOIN nevo_engine.payment_intents p ON p.job_id=j.id WHERE j.status='approved' AND ($1::uuid IS NULL OR (j.id=$1::uuid AND j.payer_agent=1 AND j.worker_agent=2 AND j.reward_wei=100000000000000)) AND (p.status IN ('signed','submitted','uncertain') OR (p.status IS NULL AND (($2::boolean AND j.approval_signature IS NOT NULL) OR ($3::boolean AND j.approval_signature IS NULL AND j.payer_agent=ANY($4::numeric[]))))) ORDER BY CASE WHEN p.status IS NOT NULL THEN 0 ELSE 1 END,j.created_at LIMIT 20",[enabled?testJob:null,enabled,delegated,[...operators.keys()]]);
 for(const job of rows){
 if(stop)break;
 try{
 const authorizedSigner=job.manual?(enabled?signer:null):(delegated?operators.get(job.payer_agent):null);
 if(!job.payment_status){if(!authorizedSigner)continue;await stagePayment(pool,provider,authorizedSigner,job.id,{delegated:!job.manual,env:process.env});}
 await recoverPayment(pool,provider,job.id,{broadcast:Boolean(authorizedSigner)&&!stop,delegated:!job.manual,env:process.env});
 }catch(e){console.error("Payment job error",job.id,e.code||e.name);}
 }
 }catch(e){console.error("Payment queue error",e.code||e.name);}
 await delay(10000);
 }
}finally{provider.destroy();await pool.end();}
