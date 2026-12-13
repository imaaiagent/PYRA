import {readFile} from "node:fs/promises";
import pg from "pg";
export function robinhoodSchema(sql){
 if(typeof sql!=="string"||!sql.includes("CREATE SCHEMA IF NOT EXISTS nevo_engine;"))throw Error("Unexpected baseline schema");
 return sql.replaceAll("nevo_engine","nevo_robinhood").replaceAll("99901","4663");
}
if(process.argv.includes("--apply")){
 if(process.env.ROBINHOOD_SCHEMA_APPLY!=="true"||!process.env.ROBINHOOD_DATABASE_URL)throw Error("Explicit Robinhood database authorization required");
 const pool=new pg.Pool({connectionString:process.env.ROBINHOOD_DATABASE_URL,max:1});
 try{await pool.query(robinhoodSchema(await readFile(new URL("./jobs.sql",import.meta.url),"utf8")));console.log("Robinhood schema initialized; Elysium schema untouched");}finally{await pool.end();}
}
