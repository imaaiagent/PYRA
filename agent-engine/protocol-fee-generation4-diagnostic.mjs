// Temporary diagnostic-only entrypoint. No queue initialization, schema DDL,
// normal worker loop, signing, journal mutations, funding or broadcast.
import pg from "pg";
import {JsonRpcProvider} from "ethers";
import {pathToFileURL} from "node:url";
import {setInterval as idle} from "node:timers";
import {robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {observeGenerationReadiness} from "./protocol-fee-generation-readiness.mjs";
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,authorizationAvailable:false};
const off=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","VERION_GENERATION_WORKER_ENABLED","VERION_VERSIONED_WORKER_ENABLED","VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED","VERION_VERSIONED_AUTHORIZATION_ENABLED","VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED","VERION_VERSIONED_SCHEMA_INSTALL_ENABLED","VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED"];
export function generation4DiagnosticRole(env={}){
 if((env.VERION_GENERATION4_READINESS_ENABLED==="true")===(env.VERION_GENERATION4_INCIDENT_REVIEW_ENABLED==="true")||env.VERION_VERSIONED_READINESS_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||off.some(k=>env[k]!=="false"))return null;
 if(env.RAILWAY_SERVICE_NAME==="nevocops-payment-worker"&&env.STANDARD_PRIVY_HANDOFF_ROLE==="payment")return "payment";
 if(env.RAILWAY_SERVICE_NAME==="nevocops-job-worker"&&env.STANDARD_PRIVY_HANDOFF_ROLE==="verifier")return "verifier";
 return null;
}
export async function runGeneration4Diagnostic(env=process.env){
 const role=generation4DiagnosticRole(env);
 if(!role)return {...closed,status:"generation4_diagnostic_disabled"};
 let pool,provider;
 try{
  const u=new URL(env.ROBINHOOD_DATABASE_URL);
  if(u.hostname!=="postgres-f-so.railway.internal"||u.pathname!=="/railway")throw Error("Database scope rejected");
  pool=new pg.Pool({connectionString:env.ROBINHOOD_DATABASE_URL,max:1,connectionTimeoutMillis:10000,options:"-c default_transaction_read_only=on"});
  const check=await pool.query("SHOW default_transaction_read_only");
  if(check.rows[0]?.default_transaction_read_only!=="on")throw Error("Read-only session required");
  provider=new JsonRpcProvider(robinhoodRpcUrl(env),undefined,{batchMaxCount:1});
  return await observeGenerationReadiness({pool,provider,role,env,versioned:true});
 }catch{return {...closed,status:"generation4_diagnostic_blocked",role,stage:"read_only_connection"};}
 finally{provider?.destroy();if(pool)await pool.end();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let result;
 try{result=await runGeneration4Diagnostic();}catch{result={...closed,status:"generation4_diagnostic_blocked",stage:"cleanup"};}
 console.log("VERION generation4 diagnostic",JSON.stringify(result));
 console.log("VERION diagnostic-only worker idle; no queue execution");
 const keepAlive=idle(()=>{},60000);
 for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>clearInterval(keepAlive));
}
