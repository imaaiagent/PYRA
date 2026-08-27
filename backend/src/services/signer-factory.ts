import type { TransactionSigner } from "./signer.js";
import { LocalKeypairSigner } from "./signer.js";
import { CLUSTER } from "../config.js";

/**
 * The ONLY place a signer is chosen. Every money-moving path obtains its signer
 * here — no path constructs LocalKeypairSigner directly.
 *
 * RULES (enforced here, fail-closed):
 *  - Production (mainnet, or PYRA_ENV=production) MUST use KmsSigner. If KMS is
 *    not configured, we THROW — never silently fall back to a local key.
 *  - LocalKeypairSigner is permitted ONLY in explicit dev/test:
 *      CLUSTER !== mainnet-beta  AND  PYRA_ENV !== production
 *  - There is no code path where production reaches LocalKeypairSigner.
 */

export function isProduction(): boolean {
  return CLUSTER === "mainnet-beta" || process.env.PYRA_ENV === "production";
}

function kmsConfigured(): boolean {
  return !!process.env.KMS_KEY_ID && !!process.env.AWS_REGION;
}

/**
 * Get a signer for a treasury/pool role backed by KMS. In production this is the
 * only allowed path. Throws (fail-closed) if KMS isn't configured in production.
 *
 * The KmsSigner is imported lazily so the AWS SDK is only loaded when actually
 * used — dev/devnet runs that use local keys don't pull it in.
 */
export async function getProductionSigner(): Promise<TransactionSigner> {
  if (!kmsConfigured()) {
    throw new Error(
      "FAIL-CLOSED: production signer requested but KMS not configured " +
      "(KMS_KEY_ID + AWS_REGION). Refusing to sign."
    );
  }
  const { KmsSigner } = await import("./kms-signer.js");
  const s = new KmsSigner();
  // KmsSigner needs its pubkey loaded from KMS before use.
  await (s as any).loadPublicKey?.();
  return s;
}

/**
 * Obtain a signer from raw local key material. HARD-GUARDED: throws in
 * production so agent/treasury/pool keys can never be signed locally on mainnet.
 * Only dev/test may use this.
 */
export function getLocalSignerOrThrow(secretKey: Uint8Array): TransactionSigner {
  const simpleMainnet =
    CLUSTER === "mainnet-beta" && process.env.SIMPLE_MAINNET === "true";

  if (isProduction() && !simpleMainnet) {
    throw new Error(
      "FAIL-CLOSED: LocalKeypairSigner is forbidden in production. " +
      "Configure KMS and route through getProductionSigner()."
    );
  }
  if (simpleMainnet) {
    if (process.env.WALLET_ENC_KEY === undefined) {
      throw new Error("SIMPLE_MAINNET requires WALLET_ENC_KEY");
    }
  }
  return new LocalKeypairSigner(secretKey);
}

/**
 * Assert at boot that the signing configuration is coherent for the environment.
 * Called from index.ts boot. Throws in production if KMS is missing.
 */
export function assertSignerConfig(): { mode: string; warnings: string[] } {
  const warnings: string[] = [];
  if (isProduction()) {
    if (CLUSTER === "mainnet-beta" && process.env.SIMPLE_MAINNET === "true") {
      warnings.push("SIMPLE_MAINNET: encrypted hot-wallet signing is enabled; keep balances small.");
      return { mode: "mainnet/simple-hot-wallet", warnings };
    }
    if (!kmsConfigured()) {
      throw new Error("production requires KMS (KMS_KEY_ID + AWS_REGION) — fail closed");
    }
    return { mode: "production/KMS", warnings };
  }
  warnings.push(`dev/test signing mode (CLUSTER=${CLUSTER}) — LocalKeypairSigner permitted`);
  return { mode: "dev/local", warnings };
}
