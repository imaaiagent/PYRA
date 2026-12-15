import pg from "pg";
import {pathToFileURL} from "node:url";
export async function auditRelease(pool){
 const c=await pool.connect();
 try{
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL statement_timeout='5000ms'");
  const {rows:[r]}=await c.query("SELECT current_database() AS database, current_schema() AS schema, to_regclass('nevo_robinhood.payment_intents') IS NOT NULL AS payments, to_regclass('nevo_robinhood.router_intents') IS NOT NULL AS router, to_regclass('nevo_robinhood.router_relay_attempts') IS NOT NULL AS relay");
  if(!r.payments)throw Error("Legacy payment table missing");
  const {rows:[pending]}=await c.query("SELECT count(*)::int AS unresolved FROM nevo_robinhood.payment_intents WHERE status IN ('signed','submitted','uncertain')");
  const {rows:[jobs]}=await c.query("SELECT count(*)::int AS approved FROM nevo_robinhood.jobs WHERE status='approved'");
  const {rows:[roles]}=await c.query("SELECT current_user AS role, pg_is_in_recovery() AS replica");
  const out={status:pending.unresolved===0?"legacy_journal_clear":"legacy_review_required",unresolved:pending.unresolved,approvedJobs:jobs.approved,routerSchemaPresent:r.router,relayJournalPresent:r.relay,database:r.database,role:roles.role,replica:roles.replica,publicLaunchApproved:false};
  await c.query("COMMIT");return out;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(!process.env.ROBINHOOD_DATABASE_URL)throw Error("Dedicated database URL required");
 const pool=new pg.Pool({connectionString:process.env.ROBINHOOD_DATABASE_URL,max:1,connectionTimeoutMillis:5000});
 try{const result=await auditRelease(pool);console.log(JSON.stringify(result));if(result.unresolved!==0)process.exitCode=2;}
 catch{console.error("Read-only release audit failed");process.exitCode=1;}finally{await pool.end();}
}
