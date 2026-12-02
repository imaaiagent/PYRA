import pg from "pg";
import { JsonRpcProvider } from "ethers";
import { executeJob } from "./worker.mjs";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
if (!process.env.DATABASE_URL) throw Error("Dedicated DATABASE_URL required");
const pool = new pg.Pool({connectionString:process.env.DATABASE_URL, max:2, connectionTimeoutMillis:10000});
const rpc = new JsonRpcProvider("https://rpc.elysium.kinetiq.xyz");
let stopping=false;
for(const signal of ["SIGINT","SIGTERM"]) process.on(signal,()=>{stopping=true;});
async function runOne(){
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const {rows}=await client.query("SELECT id, task FROM nevo_engine.jobs WHERE status='pending' AND result IS NULL AND task->>'type'='chain_snapshot' ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED");
  if(!rows.length){await client.query("COMMIT");return false;}
  const job=rows[0];
  const output=await executeJob(job.task,rpc);
  await client.query("UPDATE nevo_engine.jobs SET result=$1::jsonb WHERE id=$2 AND status='pending'",[JSON.stringify(output),job.id]);
  await client.query("COMMIT");
  return true;
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
try{
 await pool.query(await readFile(new URL("./jobs.sql",import.meta.url),"utf8"));
 while(!stopping){
  try{await runOne();}catch(e){console.error("Job processing failed",e.code||e.name);}
  await delay(5000);
 }
}finally{rpc.destroy();await pool.end();}
