import { clusterApiUrl, Keypair, PublicKey } from "@solana/web3.js";

export const CLUSTER = (process.env.CLUSTER ?? "devnet") as
  | "devnet"
  | "mainnet-beta"
  | "testnet";

// Prefer a custom RPC (e.g. Helius/QuickNode) if given — public endpoints get
// rate-limited fast and shouldn't back a real payment verifier on mainnet.
export const RPC_URL = process.env.RPC_URL || clusterApiUrl(CLUSTER);
export const PORT = Number(process.env.PORT ?? 8787);

// Simulation is explicit. Never infer it from whether a secret exists.
export const SIMULATION = (process.env.SIMULATION ?? "true").toLowerCase() === "true";

// Small-project mainnet mode: explicit opt-in to encrypted hot-wallet custody
// instead of AWS KMS. This is intentionally conservative and should only be
// used with small balances and strict payout limits.
export const SIMPLE_MAINNET = CLUSTER === "mainnet-beta" &&
  (process.env.SIMPLE_MAINNET === "true");

/**
 * The treasury public key — the address x402 payments must be sent TO, and the
 * address the verifier checks against. Derived from the secret key when present,
 * or set explicitly via TREASURY_PUBKEY (useful if you verify payments on a
 * server that shouldn't hold the spending key at all — the safer setup).
 */
export function treasuryPubkey(): PublicKey | null {
  if (process.env.TREASURY_PUBKEY) {
    try { return new PublicKey(process.env.TREASURY_PUBKEY); } catch { return null; }
  }
  const raw = process.env.TREASURY_SECRET_KEY;
  if (!raw) return null;
  try {
    const kp = raw.trim().startsWith("[")
      ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)))
      : null;
    return kp?.publicKey ?? null;
  } catch { return null; }
}

export const explorerTx = (sig: string) =>
  `https://explorer.solana.com/tx/${sig}` +
  (CLUSTER === "mainnet-beta" ? "" : `?cluster=${CLUSTER}`);

/**
 * Where agents send their x402 service payments. When set, agent spending is
 * a real on-chain transfer to this address. Without it, spending falls back to
 * DB accounting. Point it at a wallet you control (a "service treasury").
 */
export function servicePubkey(): string | null {
  return process.env.SERVICE_PUBKEY || null;
}
