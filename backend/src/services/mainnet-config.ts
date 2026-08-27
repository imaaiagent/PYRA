import { PublicKey } from "@solana/web3.js";
import { CLUSTER, RPC_URL, servicePubkey } from "../config.js";

/**
 * Explicit mainnet configuration + preflight assertions.
 *
 * The point of this file: nothing about "are we on mainnet, with the right
 * mint, to a real address" is left to accidental env vars. assertMainnetConfig()
 * is called at boot and REFUSES to start if the config is internally
 * inconsistent (e.g. CLUSTER=mainnet-beta but RPC clearly points at devnet, or
 * a required address is missing/invalid).
 *
 * This does NOT make mainnet "safe" — it makes the network/mint/address
 * configuration explicit and checkable, which is one prerequisite among several
 * (see the readiness report for the rest).
 */

// Canonical mainnet USDC mint (Circle). Verify before trusting.
export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
// Devnet USDC (for reference / to reject on mainnet).
export const DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

export interface NetConfig {
  network: string;
  rpcUrl: string;
  usdcMint: string;
  servicePubkey: string | null;
  isMainnet: boolean;
}

export function netConfig(): NetConfig {
  const isMainnet = CLUSTER === "mainnet-beta";
  return {
    network: CLUSTER,
    rpcUrl: RPC_URL,
    usdcMint: process.env.USDC_MINT || (isMainnet ? MAINNET_USDC_MINT : DEVNET_USDC_MINT),
    servicePubkey: servicePubkey(),
    isMainnet,
  };
}

function validPubkey(s?: string | null): boolean {
  if (!s) return false;
  try { new PublicKey(s); return true; } catch { return false; }
}

/**
 * Fail-fast preflight. Throws (aborting boot) if config is inconsistent.
 * Returns a list of warnings that don't block boot but must be reviewed.
 */
export function assertMainnetConfig(): { ok: boolean; warnings: string[] } {
  const cfg = netConfig();
  const warnings: string[] = [];

  if (!cfg.isMainnet) {
    // Not mainnet — nothing to assert here, but say so loudly.
    warnings.push(`network is ${cfg.network} (not mainnet-beta)`);
    return { ok: true, warnings };
  }

  // --- mainnet: hard requirements ---
  if (!process.env.RPC_URL) {
    throw new Error("mainnet requires an explicit RPC_URL (public endpoints rate-limit)");
  }
  if (/devnet|testnet/i.test(cfg.rpcUrl)) {
    throw new Error(`mainnet but RPC_URL points at ${cfg.rpcUrl}`);
  }
  if (cfg.usdcMint === DEVNET_USDC_MINT) {
    throw new Error("mainnet but USDC_MINT is the devnet mint");
  }
  if (!validPubkey(cfg.usdcMint)) {
    throw new Error("USDC_MINT is not a valid pubkey");
  }
  if (!validPubkey(cfg.servicePubkey)) {
    throw new Error("SERVICE_PUBKEY missing/invalid — payments have no destination");
  }
  // Mainnet has two explicit custody modes:
  //   - KMS (recommended)
  //   - SIMPLE_MAINNET=true: small, capped encrypted hot-wallet mode.
  // Never silently fall back between them.
  const kmsConfigured = !!process.env.KMS_KEY_ID && !!process.env.AWS_REGION;
  const simple = process.env.SIMPLE_MAINNET === "true";

  if (!kmsConfigured && !simple) {
    throw new Error(
      "mainnet requires KMS, or explicit SIMPLE_MAINNET=true for the small-project " +
      "encrypted hot-wallet mode."
    );
  }

  if (simple) {
    if (!process.env.REWARD_POOL_SECRET) {
      throw new Error("SIMPLE_MAINNET requires REWARD_POOL_SECRET");
    }
    if (!process.env.WALLET_ENC_KEY) {
      throw new Error("SIMPLE_MAINNET requires WALLET_ENC_KEY for encrypted agent keys");
    }
    if (process.env.PAYOUT_MAX_PER_RECIPIENT === undefined ||
        process.env.PAYOUT_MAX_TOTAL === undefined) {
      throw new Error("SIMPLE_MAINNET requires explicit payout caps");
    }
    warnings.push(
      "SIMPLE_MAINNET enabled: encrypted hot-wallet custody is used instead of KMS. " +
      "Keep agent/reward-pool balances small and treat the server as a custodial hot wallet."
    );
  } else if (process.env.TREASURY_SECRET_KEY || process.env.REWARD_POOL_SECRET) {
    throw new Error(
      "mainnet KMS mode refuses plaintext signing keys (TREASURY_SECRET_KEY / REWARD_POOL_SECRET)"
    );
  }

  return { ok: true, warnings };
}
