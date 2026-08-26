// settle() deterministic gate tests. TREASURY key must be set BEFORE import so
// SIMULATION is false and the real gate branch is exercised.
import { Keypair } from "@solana/web3.js";
process.env.TREASURY_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));

const { settle } = await import("../src/services/settle.js");

let PASS=0, FAIL=0;
const t=(n,c)=>{ if(c){PASS++;console.log("✓ "+n)}else{FAIL++;console.log("✗ "+n)} };
const threws = async (fn) => { try { await fn(); return false; } catch { return true; } };

// No toPubkey → accounting-only branch (no real transfer), returns sig.
{ const r = await settle({ kind:"fund", amountUsd:1, memo:"t" }); t("accounting-only settle (no dest) returns sig", !!r.sig); }

// malformed destination
t("settle malformed destination throws", await threws(() =>
  settle({ kind:"reward", amountUsd:1, memo:"t", toPubkey:"not-a-key" })));
// invalid amounts
t("settle zero amount throws", await threws(() =>
  settle({ kind:"reward", amountUsd:0, memo:"t", toPubkey: Keypair.generate().publicKey.toBase58() })));
t("settle negative amount throws", await threws(() =>
  settle({ kind:"reward", amountUsd:-5, memo:"t", toPubkey: Keypair.generate().publicKey.toBase58() })));
// valid pubkey but not on allowlist
process.env.SETTLE_ALLOWLIST = Keypair.generate().publicKey.toBase58();
t("settle destination not on allowlist throws", await threws(() =>
  settle({ kind:"reward", amountUsd:1, memo:"t", toPubkey: Keypair.generate().publicKey.toBase58() })));

console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL?1:0);
