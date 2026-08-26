// Proves production can never use LocalKeypairSigner, and fails closed w/o KMS.
// Env is set BEFORE importing the factory (config reads env at import time).
let PASS=0, FAIL=0;
const t=(n,c)=>{ if(c){PASS++;console.log("✓ "+n)}else{FAIL++;console.log("✗ "+n)} };

import { Keypair } from "@solana/web3.js";
const fakeSecret = Keypair.generate().secretKey; // valid key; guard must still block in prod

// --- Case A: production via PYRA_ENV ---
process.env.PYRA_ENV = "production";
delete process.env.KMS_KEY_ID; delete process.env.AWS_REGION;
{
  const f = await import("../src/services/signer-factory.js?case=a");
  t("isProduction() true when PYRA_ENV=production", f.isProduction() === true);
  let threw=false; try { f.getLocalSignerOrThrow(fakeSecret); } catch { threw=true; }
  t("getLocalSignerOrThrow THROWS in production", threw);
  let threw2=false; try { await f.getProductionSigner(); } catch { threw2=true; }
  t("getProductionSigner FAILS CLOSED without KMS", threw2);
  let threw3=false; try { f.assertSignerConfig(); } catch { threw3=true; }
  t("assertSignerConfig THROWS in prod without KMS", threw3);
}

// --- Case B: dev (no PYRA_ENV, devnet) ---
delete process.env.PYRA_ENV;
{
  const f = await import("../src/services/signer-factory.js?case=b");
  t("isProduction() false in dev", f.isProduction() === false);
  let ok=true; try { f.getLocalSignerOrThrow(fakeSecret); } catch { ok=false; }
  t("getLocalSignerOrThrow ALLOWED in dev", ok);
  const cfg = f.assertSignerConfig();
  t("assertSignerConfig dev mode ok", cfg.mode === "dev/local");
}

console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL?1:0);
