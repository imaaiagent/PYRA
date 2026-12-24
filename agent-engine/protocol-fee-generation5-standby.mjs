// Isolated exact-job operational entrypoint. No schema initialization or
// general queue work. Live execution requires explicit release flags AND the
// fresh owner-signed generation-5 authorization in the existing journal.
import pg from "pg";
import {JsonRpcProvider} from "ethers";
import {pathToFileURL} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {versionedWorkerGate} from "./protocol-fee-versioned-live-gate.mjs";
import {runGenerationWorkerTick} from "./protocol-fee-generation-worker.mjs";
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false};
export function generation5StandbyRole(env={}){
 if(env.VERION_GENERATION5_OPERATING_RELEASE!=="exact-generation5-v1"||env.VERION_EXPECTED_GENERATION!=="5"||env.VERION_GENERATION4_READINESS_ENABLED==="true"||env.VERION_GENERATION4_INCIDENT_REVIEW_ENABLED==="true"||env.VERION_VERSIONED_READINESS_ENABLED==="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_VERSIONED_AUTHORIZATION_ENABLED!=="false"||env.VERION_GENERATION_SCHEMA_INSTALL_ENABLED!=="false"||env.VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED!=="false"||env.VERION_VERSIONED_SCHEMA_INSTALL_ENABLED!=="false"||env.VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED!=="false")return null;
 if(env.RAILWAY_SERVICE_NAME==="nevocops-payment-worker"&&env.STANDARD_PRIVY_HANDOFF_ROLE==="payment")return "payment";
 if(env.RAILWAY_SERVICE_NAME==="nevocops-job-worker"&&env.STANDARD_PRIVY_HANDOFF_ROLE==="verifier")return "verifier";
 return null;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const env=process.env,role=generation5StandbyRole(env);let pool,provider,stop=false,halted=false,last="";
 for(const signal of ["SIGTERM","SIGINT"])process.once(signal,()=>{stop=true;});
 try{
  if(!role)throw Error("scope");
  const u=new URL(env.ROBINHOOD_DATABASE_URL);
  if(u.hostname!=="postgres-f-so.railway.internal"||u.pathname!=="/railway")throw Error("database");
  if(env.VERION_VERSIONED_WORKER_ENABLED!=="true"){
   console.log("VERION generation5 standby",JSON.stringify({...closed,status:"generation5_standby_disarmed",role}));
   while(!stop)await delay(1000);
  }else{
   pool=new pg.Pool({connectionString:env.ROBINHOOD_DATABASE_URL,max:2,connectionTimeoutMillis:10000});
   if(!versionedWorkerGate({pool,env,role}))throw Error("release gate");
   provider=new JsonRpcProvider(robinhoodRpcUrl(env),undefined,{batchMaxCount:1});
   while(!stop){
    if(!halted){
     const r=await runGenerationWorkerTick({pool,provider,role,env,versioned:true});
     const safe={status:r.status,role,paymentAuthorized:r.paymentAuthorized,broadcast:r.broadcast,retryAllowed:false,stage:r.stage??null,reviewStatus:r.reviewStatus??null,reviewStage:r.reviewStage??null,quoteStatus:r.quoteStatus??null,quoteStage:r.quoteStage??null,txHash:r.txHash??null};
     const line=JSON.stringify(safe);if(line!==last){console.log("VERION generation5 operating",line);last=line;}
     if(["one_shot_blocked","attempt_manual_review","hash_recorded_manual_receipt_review","existing_attempt_manual_review","generation_worker_unexpected_generation","generation_worker_blocked"].includes(r.status)){halted=true;console.log("VERION generation5 halted; no retry");}
    }
    if(!stop)await delay(1000);
   }
  }
 }catch{console.log("VERION generation5 operating",JSON.stringify({...closed,status:"generation5_operating_blocked",role}));while(!stop)await delay(1000);}
 finally{provider?.destroy();if(pool)await pool.end();}
}
