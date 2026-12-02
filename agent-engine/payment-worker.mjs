import pg from "pg";
import { JsonRpcProvider, Wallet } from "ethers";
import { stagePayment, recoverPayment } from "./payment-store.mjs";
import { setTimeout as delay } from "node:timers/promises";
if (!process.env.DATABASE_URL) throw Error("DATABASE_URL required");
const enabled=process.env.PAYMENT_EXECUTION_ENABLED==="true";
const testJob=process.env.PAYMENT_TEST_JOB_ID;
if(enabled&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(testJob||""))throw Error("Explicit test job required");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
const provider=new JsonRpcProvider("https://rpc.elysium.kinetiq.xyz");
let stop=false;
for(const s of ["SIGINT","SIGTERM"])process.on(s,()=>{stop=true;});
try{
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const signer=enabled?new Wallet(process.env.OPERATOR_PRIVATE_KEY,provider):null;
 if(enabled&&signer.address.toLowerCase()!=="0x614d46db9e4799d93e22a6c8b4b199294ed8b936")throw Error("Wrong test operator");
 console.log(enabled?"Payment execution enabled":"Read-only payment monitoring");
 while(!stop){
 try{
 const {rows}=await pool.query("SELECT j.id,p.status AS payment_status FROM nevo_engine.jobs j LEFT JOIN nevo_engine.payment_intents p ON p.job_id=j.id WHERE j.status='approved' AND ($1::uuid IS NULL OR (j.id=$1::uuid AND j.payer_agent=1 AND j.worker_agent=2 AND j.reward_wei=100000000000000)) AND (p.status IS NULL OR p.status IN ('signed','submitted','uncertain')) ORDER BY j.created_at LIMIT 20",[enabled?testJob:null]);
 for(const job of rows){
 if(stop)break;
 try{
 if(!job.payment_status){if(!enabled)continue;await stagePayment(pool,provider,signer,job.id);}
 await recoverPayment(pool,provider,job.id,{broadcast:enabled});
 }catch(e){console.error("Payment job error",job.id,e.code||e.name);}
 }
 }catch(e){console.error("Payment queue error",e.code||e.name);}
 await delay(10000);
 }
}finally{provider.destroy();await pool.end();}
