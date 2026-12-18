// Exact-job execution release gate. Installation and read-only readiness do
// not grant this release. Frozen schema is deliberately incompatible.
import {readFileSync} from "node:fs";
import {generationWorkerGate,assertGenerationSchemaReady} from "./protocol-fee-generation-live-scope.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const tables=["protocol_fee_authorization_versions","protocol_fee_versioned_vouchers","protocol_fee_versioned_attempts","protocol_fee_versioned_hashes","protocol_fee_versioned_outcomes"];
export function versionedWorkerGate({pool,env={},role}={}){
 if(env.NODE_ENV==="test"||env.VERION_VERSIONED_WORKER_ENABLED!=="true"||env.VERION_VERSIONED_EXECUTION_RELEASE!=="versioned-exact-job-v1"||env.VERION_GENERATION_WORKER_ENABLED!=="false"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED!=="false"||env.VERION_VERSIONED_SCHEMA_INSTALL_ENABLED!=="false"||env.VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED!=="false"||env.VERION_VERSIONED_READINESS_ENABLED==="true"||env.VERION_GENERATION_READINESS_ENABLED==="true"||env.VERION_GENERATION_INCIDENT_ENABLED==="true"||env.VERION_VERSIONED_PREFLIGHT_ENABLED==="true"||env.VERION_PROTOCOL_FEE_BASE_FEE_DRIFT_ENABLED!=="true")return false;
 return generationWorkerGate({pool,role,env:{...env,VERION_GENERATION_WORKER_ENABLED:"true"}});
}
export async function versionedSchemaActive(client){
 const {rows}=await client.query("SELECT r.relname AS name, EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=r.oid AND t.tgname='a00_versioned_schema_frozen') AS frozen, EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=r.oid AND t.tgname='a00_versioned_exact_job' AND t.tgenabled='A' AND t.tgtype=7 AND t.tgfoid=to_regprocedure('nevo_robinhood.guard_versioned_exact_job()')) AS scoped FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='nevo_robinhood' AND r.relkind='r' AND r.relname=ANY($1::text[])",[tables]);
 return rows.length===tables.length&&tables.every(name=>rows.some(r=>r.name===name&&r.frozen===false&&r.scoped===true));
}
export async function assertVersionedSchemaActive(client,env){
 await assertGenerationSchemaReady(client,env);
 if(!await versionedSchemaActive(client))throw Error("Versioned schema not active");
}
export function versionedJournalNames(generation){
 if(!Number.isSafeInteger(generation)||generation<3)throw Error("Invalid version");
 return {attempt:"protocol_fee_versioned_attempts",hash:"protocol_fee_versioned_hashes",voucher:"protocol_fee_versioned_vouchers",outcome:"protocol_fee_versioned_outcomes"};
}
export async function assertVersionedNoAttempt(client,jobId=target.jobId){
 if(jobId!==target.jobId)throw Error("Wrong exact job");
 for(const table of ["protocol_fee_versioned_attempts","protocol_fee_versioned_hashes","protocol_fee_versioned_outcomes"]){
  const {rows:[r]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+" WHERE job_id=$1) AS conflict",[jobId]);
  if(r?.conflict!==false)throw Error("Versioned attempt requires reconciliation");
 }
}
