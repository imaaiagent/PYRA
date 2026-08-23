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
  // KMS boundary: on mainnet we FAIL CLOSED unless a KMS signer is configured,
  // and we refuse to run mainnet on a plaintext key.
  const kmsConfigured = !!process.env.KMS_KEY_ID && !!process.env.AWS_REGION;
  const plaintextKeys = !!(process.env.TREASURY_SECRET_KEY || process.env.REWARD_POOL_SECRET || process.env.WALLET_ENC_KEY);

  if (!kmsConfigured) {
    throw new Error(
      "mainnet requires KMS (KMS_KEY_ID + AWS_REGION). Refusing to run mainnet " +
      "with a local/plaintext signer. This is the production hardening boundary."
    );
  }
  if (plaintextKeys) {
    warnings.push(
      "PLAINTEXT KEY MATERIAL present in env on mainnet (TREASURY_SECRET_KEY / " +
      "REWARD_POOL_SECRET / WALLET_ENC_KEY). KMS is configured, but these should " +
      "be removed so no plaintext signing path remains. Human review required."
    );
  }
  return { ok: true, warnings };
}
