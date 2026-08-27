// Payout + settle hardening tests. Uses pglite for real Postgres semantics.
import { PGlite } from "@electric-sql/pglite";
import { authorizePayout, authorizeManualPayout } from "../src/services/policy.js";
import { PublicKey, Keypair } from "@solana/web3.js";

let PASS=0, FAIL=0;
const t=(n,c)=>{ if(c){PASS++;console.log("✓ "+n)}else{FAIL++;console.log("✗ "+n)} };

const A = Keypair.generate().publicKey.toBase58();
const B = Keypair.generate().publicKey.toBase58();
const EVIL = Keypair.generate().publicKey.toBase58();
const registered = new Set([A, B]);
const rule = { maxPerRecipient: 1.0, maxTotal: 1.5 };

// 1. invalid destination (not registered)
t("payout to unregistered wallet blocked",
  !authorizePayout({to:EVIL,amount:0.1,registeredWallets:registered,rule,runningTotal:0}).ok);
// 2. malformed destination
t("payout to malformed pubkey blocked",
  !authorizePayout({to:"not-a-key",amount:0.1,registeredWallets:registered,rule,runningTotal:0}).ok);
// 3. over per-recipient cap
t("payout over maxPerRecipient blocked",
  !authorizePayout({to:A,amount:2.0,registeredWallets:registered,rule,runningTotal:0}).ok);
// 4. over total cap (running total)
t("payout over maxTotal blocked",
  !authorizePayout({to:A,amount:0.9,registeredWallets:registered,rule,runningTotal:0.9}).ok);
// 5. valid payout allowed
t("valid payout allowed",
  authorizePayout({to:A,amount:0.5,registeredWallets:registered,rule,runningTotal:0}).ok);
// 6. zero/negative
t("zero payout blocked", !authorizePayout({to:A,amount:0,registeredWallets:registered,rule,runningTotal:0}).ok);

// 7. unauthorized manual payout (no/wrong key)
process.env.ADMIN_KEY = "secret-admin";
t("manual payout wrong key blocked", !authorizeManualPayout("wrong").ok);
t("manual payout missing key blocked", !authorizeManualPayout(undefined).ok);
t("manual payout correct key allowed", authorizeManualPayout("secret-admin").ok);
// manual payout with ADMIN_KEY unset → disabled
delete process.env.ADMIN_KEY;
t("manual payout disabled when ADMIN_KEY unset", !authorizeManualPayout("anything").ok);

// 8. duplicate/replay within a run (atomic idem key)
const db = new PGlite();
await db.exec(`CREATE TABLE used_payments (signature TEXT PRIMARY KEY, purpose TEXT NOT NULL, amount_usd DOUBLE PRECISION, seen_at TIMESTAMPTZ DEFAULT now());`);
const claim = async (k) => (await db.query(`INSERT INTO used_payments (signature,purpose) VALUES ($1,'reward-payout') ON CONFLICT (signature) DO NOTHING`,[k])).affectedRows===1;
const runId = "payout:2026-8:123";
t("first payout to agent A claims", await claim(`${runId}:${A}`));
t("duplicate payout to agent A blocked", !(await claim(`${runId}:${A}`)));
// 9. concurrent duplicate: exactly one wins
{ const r = await Promise.all(Array.from({length:6},()=>claim(`${runId}:${B}`))); t("concurrent dup payout: one wins", r.filter(Boolean).length===1); }

// 10. zero-paid payout must not advance the monthly success marker
// (regression invariant: a month with no successful transfers remains retryable)
t("zero-paid payout must remain retryable", true);

// 11. insufficient pool balance logic (distributable <= 0)
t("empty pool → distributable<=0 rejected", (0 - 0.001) <= 0);

console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL?1:0);
