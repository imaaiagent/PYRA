import {readFile} from "node:fs/promises";
import pg from "pg";
export function robinhoodSchema(sql){
 if(typeof sql!=="string"||!sql.includes("CREATE SCHEMA IF NOT EXISTS nevo_engine;"))throw Error("Unexpected baseline schema");
 const boundaries=sql.match(/^\s*(?:BEGIN|COMMIT|ROLLBACK)\s*;\s*$/gim)||[];
 if(boundaries.length!==2||boundaries[0].trim().toUpperCase()!=="BEGIN;"||boundaries[1].trim().toUpperCase()!=="COMMIT;")throw Error("Unexpected baseline transaction boundaries");
 return sql.replace(/^\s*(?:BEGIN|COMMIT)\s*;\s*$/gim,"\n").replaceAll("nevo_engine","nevo_robinhood").replaceAll("99901","4663");
}
export async function initializeRobinhoodSchema(pool,env=process.env){
 if(env.ROBINHOOD_SCHEMA_APPLY!=="true"||!env.ROBINHOOD_DATABASE_URL)throw Error("Explicit Robinhood database authorization required");
 const client=await pool.connect();
 try{await client.query("BEGIN");await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["verion-robinhood-schema"]);await client.query(robinhoodSchema(await readFile(new URL("./jobs.sql",import.meta.url),"utf8")));await client.query("ALTER TABLE nevo_robinhood.assignment_trials DROP CONSTRAINT IF EXISTS assignment_trials_task_check");await client.query("ALTER TABLE nevo_robinhood.assignment_trials ADD CONSTRAINT assignment_trials_task_check CHECK(task->>\'type\' IN (\'chain_snapshot\',\'token_supply_report\',\'contract_security_report\',\'wallet_balance_report\',\'abi_codec_development\',\'token_holder_sample_report\',\'v4_token_launch_report\',\'v4_pool_report\',\'v4_swap_volume_report\',\'market_intelligence_report\',\'v4_pool_forecast_report\',\'v4_trading_analysis_report\'))");await client.query("COMMIT");}catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
if(process.argv.includes("--apply")){
 if(process.env.ROBINHOOD_SCHEMA_APPLY!=="true"||!process.env.ROBINHOOD_DATABASE_URL)throw Error("Explicit Robinhood database authorization required");
 const pool=new pg.Pool({connectionString:process.env.ROBINHOOD_DATABASE_URL,max:1});
 try{await initializeRobinhoodSchema(pool);console.log("Robinhood schema initialized; Elysium schema untouched");}finally{await pool.end();}
}
