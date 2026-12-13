import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {robinhoodSchema} from "./robinhood-schema.mjs";
test("Robinhood schema isolates agent IDs, jobs, signatures, balances and payment intents",async()=>{
 const sql=robinhoodSchema(await readFile(new URL("./jobs.sql",import.meta.url),"utf8"));
 assert.ok(sql.includes("CREATE SCHEMA IF NOT EXISTS nevo_robinhood;"));
 assert.ok(sql.includes("CHECK(chain_id=4663)"));
 assert.ok(!sql.includes("nevo_engine"));assert.ok(!sql.includes("99901"));
 assert.ok(sql.includes("nevo_robinhood.payment_intents"));
});
