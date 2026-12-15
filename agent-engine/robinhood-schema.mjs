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
 try{await client.query("BEGIN");await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["verion-robinhood-schema"]);await client.query(robinhoodSchema(await readFile(new URL("./jobs.sql",import.meta.url),"utf8")));await client.query("ALTER TABLE nevo_robinhood.assignment_trials DROP CONSTRAINT IF EXISTS assignment_trials_task_check");await client.query("ALTER TABLE nevo_robinhood.assignment_trials ADD CONSTRAINT assignment_trials_task_check CHECK(task->>\'type\' IN (\'chain_snapshot\',\'token_supply_report\',\'contract_security_report\',\'wallet_balance_report\',\'abi_codec_development\',\'token_holder_sample_report\',\'v4_token_launch_report\',\'v4_pool_report\',\'v4_swap_volume_report\',\'market_intelligence_report\',\'v4_pool_forecast_report\',\'v4_trading_analysis_report\'))");await client.query("CREATE TABLE IF NOT EXISTS nevo_robinhood.owner_discovery_snapshots (agent_id numeric(78,0) PRIMARY KEY REFERENCES nevo_robinhood.runtime_profiles(agent_id), owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'), runtime_revision bigint NOT NULL, capability_revision integer NOT NULL CHECK(capability_revision>0), checked_at timestamptz NOT NULL, candidate_count integer NOT NULL CHECK(candidate_count BETWEEN 0 AND 10))");await client.query("CREATE TABLE IF NOT EXISTS nevo_robinhood.signer_provision_requests (agent_id numeric(78,0) PRIMARY KEY CHECK(agent_id>0), owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'), vault text NOT NULL CHECK(vault ~ '^0x[0-9a-f]{40}$'), request_id text NOT NULL UNIQUE CHECK(request_id ~ '^0x[0-9a-f]{64}$'), expires_at bigint NOT NULL, signature text NOT NULL, state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','provisioned')), operator_address text UNIQUE CHECK(operator_address ~ '^0x[0-9a-f]{40}$'), key_ref text UNIQUE CHECK(key_ref ~ '^[A-Za-z0-9_-]{1,128}$'), created_at timestamptz NOT NULL DEFAULT now(), CHECK((state='provisioned')=(operator_address IS NOT NULL AND key_ref IS NOT NULL)), CHECK((operator_address IS NULL)=(key_ref IS NULL)))");await client.query("COMMIT");}catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
if(process.argv.includes("--apply")){
 if(process.env.ROBINHOOD_SCHEMA_APPLY!=="true"||!process.env.ROBINHOOD_DATABASE_URL)throw Error("Explicit Robinhood database authorization required");
 const pool=new pg.Pool({connectionString:process.env.ROBINHOOD_DATABASE_URL,max:1});
 try{await initializeRobinhoodSchema(pool);console.log("Robinhood schema initialized; Elysium schema untouched");}finally{await pool.end();}
}
