import pg from "pg";
import {refreshBillingSnapshot} from "./billing-snapshot.mjs";
import {setTimeout as delay} from "node:timers/promises";
// Run in a dedicated private worker, never in the public API process.
if(process.env.INFERENCE_BILLING_READ_ENABLED!=="true")throw Error("Billing worker disabled");
if(!process.env.ROBINHOOD_DATABASE_URL||!process.env.OPENAI_BILLING_ADMIN_KEY||!process.env.OPENAI_BILLING_PROJECT_ID)throw Error("Billing worker configuration missing");
const pool=new pg.Pool({connectionString:process.env.ROBINHOOD_DATABASE_URL,max:1,connectionTimeoutMillis:10000,statement_timeout:15000});
const controller=new AbortController();
for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>controller.abort());
try{
 while(!controller.signal.aborted){
  try{
   const report=await refreshBillingSnapshot({pool});
   console.info("Billing snapshot",report.state);
  }catch{
   console.error("Billing snapshot refresh failed");
  }
  try{await delay(1800000,undefined,{signal:controller.signal});}catch(e){if(e.name!=="AbortError")throw e;}
 }
}finally{await pool.end();}
