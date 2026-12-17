import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import pg from "pg";
import {JsonRpcProvider} from "ethers";
import {inspectLegacyQuarantine} from "./protocol-fee-legacy-quarantine.mjs";
import {inspectProductionFeeSchema} from "./protocol-fee-production-inspection.mjs";
import {feeMigrationSqlDigest,installApprovedProtocolFeeSchema} from "./protocol-fee-migration-rehearsal.mjs";
const closed={paymentAuthorized:false,broadcast:false,collectionEnabled:false,productionActivated:false};
// Explicit maintenance CLI. Inspection is default; never called at startup.
// Operator must independently verify service pause, backup and compatible release.
export async function runFeeMaintenance({args=[],env=process.env,pool,readManifest=readFile}={}){
 const mode=args[0]??"inspect";
 if(mode==="inspect"&&args.length<=1){
  const state=await inspectProductionFeeSchema({pool,env});
  return {...state,sqlDigest:await feeMigrationSqlDigest(),...closed};
 }
 if(mode==="inspect-quarantine"&&args.length===1){
  if(env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||!env.ROBINHOOD_RPC_URL)throw Error("Maintenance command blocked");
  const provider=new JsonRpcProvider(env.ROBINHOOD_RPC_URL,undefined,{batchMaxCount:1});
  try{return {...await inspectLegacyQuarantine({pool,env,provider}),...closed};}finally{provider.destroy();}
 }
 if(mode!=="apply-schema-only"||args.length!==2||env.VERION_FEE_PRODUCTION_MIGRATION!=="explicit-maintenance-v1")throw Error("Maintenance command blocked");
 const raw=await readManifest(args[1],"utf8");
 if(typeof raw!=="string"||raw.length>16384)throw Error("Invalid manifest");
 const approval=JSON.parse(raw);
 return {...await installApprovedProtocolFeeSchema({pool,env,approval}),...closed};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 let pool;
 try{
  const env=process.env;
  if(!env.ROBINHOOD_DATABASE_URL||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal")throw Error("Wrong production target");
  pool=new pg.Pool({connectionString:env.ROBINHOOD_DATABASE_URL,max:1,connectionTimeoutMillis:5000});
  const result=await runFeeMaintenance({args:process.argv.slice(2),env,pool});
  console.log(JSON.stringify(result,null,2));
  if(!["production_schema_observed","legacy_quarantine_observed","fee_schema_installed_only"].includes(result.status))process.exitCode=1;
 }catch{
  console.log(JSON.stringify({...closed,status:"fee_maintenance_blocked",migrationState:"not_confirmed_reinspect_before_retry"}));
  process.exitCode=1;
 }finally{if(pool)await pool.end();}
}
