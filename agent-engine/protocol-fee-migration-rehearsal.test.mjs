import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {rehearseProtocolFeeMigration} from "./protocol-fee-migration-rehearsal.mjs";
test("migration rehearsal rejects production-like database targets before connecting",async()=>{
 const url="postgresql://localhost/production";
 await assert.rejects(rehearseProtocolFeeMigration({pool:{options:{connectionString:url},connect(){throw Error("unexpected connection")}},env:{ROBINHOOD_DATABASE_URL:url,SETTLEMENT_PAUSED:"true",VERION_FEE_MIGRATION_REHEARSAL:"isolated-ci-only"}}),/Disposable local database required/);
});
test("fee migration rehearses actual legacy schema and rolls back every new table",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true",SETTLEMENT_PAUSED:"true",VERION_FEE_MIGRATION_REHEARSAL:"isolated-ci-only"};
 const pool=new pg.Pool({connectionString:url,max:1});
 try{
 await initializeRobinhoodSchema(pool,env);
 for(const f of ["standard-privy-wallet-reviews.sql","privy-production-consents.sql","privy-execution-journal.sql","privy-voucher-reservations.sql","privy-consent-generations.sql"])await pool.query(await readFile(new URL("./"+f,import.meta.url),"utf8"));
 const result=await rehearseProtocolFeeMigration({pool,env});
 assert.equal(result.status,"fee_migration_rehearsed");
 assert.equal(result.rolledBack,true);assert.equal(result.ledgerPreserved,true);assert.equal(result.paymentAuthorized,false);
 assert.ok(result.guardsChecked>=17);
 }finally{await pool.end();}
});
