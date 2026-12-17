// Candidate frozen migration. The reviewed SQL file remains test-only when
// executed directly. No startup installation or production activation.
import {readFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,recoveryAuthorized:false,executionReady:false};
const tables=["protocol_fee_authorization_versions","protocol_fee_versioned_vouchers","protocol_fee_versioned_attempts","protocol_fee_versioned_hashes","protocol_fee_versioned_outcomes"];
const views=["protocol_fee_authorization_history","protocol_fee_current_authorization"];
const legacy=["protocol_fee_wallet_reviews","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_hashes","protocol_fee_outcomes","protocol_fee_receipt_links","protocol_fee_successor_proposals","protocol_fee_generation_cutovers","protocol_fee_generation_authorizations","protocol_fee_generation_vouchers","protocol_fee_generation_attempts","protocol_fee_generation_hashes","protocol_fee_generation_outcomes"];
const deny=()=>Error("Versioned schema migration blocked");
export function versionedSchemaStatements(){
 const source=readFileSync(new URL("./protocol-fee-versioned-authorization.sql",import.meta.url),"utf8");
 const header=/^(?:--[^\n]*\n)*BEGIN;\nDO \$\$ BEGIN\n IF current_database\(\)<>'verion_coordination_test' THEN RAISE EXCEPTION 'Versioned authorization migration is test-only'; END IF;\nEND \$\$;\nSELECT pg_advisory_xact_lock\(4663,8135\);\n/;
 const m=source.match(header);if(!m||!source.endsWith("COMMIT;\n"))throw deny();
 return source.slice(m[0].length,-"COMMIT;\n".length);
}
export async function inspectVersionedFrozenSchema(client){
 const {rows}=await client.query("SELECT r.relname AS name, r.relkind AS kind, EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=r.oid AND t.tgname='a00_versioned_schema_frozen' AND t.tgenabled='A' AND t.tgtype=7 AND t.tgfoid=to_regprocedure('nevo_robinhood.freeze_versioned_schema()')) AS frozen FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='nevo_robinhood' AND r.relname=ANY($1::text[])",[[...tables,...views]]);
 if(rows.length===0)return {status:"versioned_schema_absent",tableCount:0};
 if(rows.length!==tables.length+views.length||!tables.every(name=>rows.some(r=>r.name===name&&r.kind==="r"&&r.frozen===true))||!views.every(name=>rows.some(r=>r.name===name&&r.kind==="v")))return {status:"versioned_schema_incomplete_or_unfrozen"};
 for(const table of tables){const {rows:[n]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+") AS populated");if(n?.populated!==false)return {status:"versioned_schema_not_empty"};}
 return {status:"versioned_schema_frozen",tableCount:tables.length};
}
async function snapshot(client,jobId){
 const out={};
 for(const table of legacy){
  const {rows:[p]}=await client.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+table]);if(p?.present!==true)throw deny();
  const {rows}=await client.query("SELECT to_jsonb(t) AS row FROM nevo_robinhood."+table+" t WHERE job_id=$1 ORDER BY to_jsonb(t)::text",[jobId]);out[table]=rows;
 }
 return out;
}
// Caller owns the transaction. This is deliberately fixture-only until
// worker integration and the full production migration review are complete.
export async function installFrozenVersionedSchemaFixture({client,env={},jobId}={}){
 if(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_GENERATION_WORKER_ENABLED==="true"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED==="true")throw deny();
 const {rows:[db]}=await client.query("SELECT current_database() AS name");if(db?.name!=="verion_coordination_test")throw deny();
 await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const prior=await inspectVersionedFrozenSchema(client);
 if(prior.status==="versioned_schema_frozen")return {...closed,...prior,schemaOnly:true};
 if(prior.status!=="versioned_schema_absent")throw deny();
 const before=await snapshot(client,jobId);
 if(before.protocol_fee_generation_authorizations.length!==1||before.protocol_fee_generation_vouchers.length!==1||before.protocol_fee_generation_attempts.length||before.protocol_fee_generation_hashes.length||before.protocol_fee_generation_outcomes.length||before.protocol_fee_attempts.length||before.protocol_fee_hashes.length||before.protocol_fee_outcomes.length)throw deny();
 await client.query(versionedSchemaStatements());
 await client.query("CREATE FUNCTION nevo_robinhood.freeze_versioned_schema() RETURNS trigger LANGUAGE plpgsql AS $freeze$ BEGIN RAISE EXCEPTION 'Versioned schema is frozen'; END; $freeze$;");
 for(const table of tables){
  await client.query("CREATE TRIGGER a00_versioned_schema_frozen BEFORE INSERT ON nevo_robinhood."+table+" FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.freeze_versioned_schema()");
  await client.query("ALTER TABLE nevo_robinhood."+table+" ENABLE ALWAYS TRIGGER a00_versioned_schema_frozen");
 }
 const result=await inspectVersionedFrozenSchema(client);
 if(result.status!=="versioned_schema_frozen"||!isDeepStrictEqual(before,await snapshot(client,jobId)))throw deny();
 return {...closed,...result,schemaOnly:true};
}
