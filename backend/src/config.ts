import { clusterApiUrl, Keypair, PublicKey } from "@solana/web3.js";

export const CLUSTER = (process.env.CLUSTER ?? "devnet") as
  | "devnet"
  | "mainnet-beta"
  | "testnet";

// Prefer a custom RPC (e.g. Helius/QuickNode) if given — public endpoints get
// rate-limited fast and shouldn't back a real payment verifier on mainnet.
export const RPC_URL = process.env.RPC_URL || clusterApiUrl(CLUSTER);
export const PORT = Number(process.env.PORT ?? 8787);

// If no treasury key is provided, we run in SIMULATION mode: the economy works
// end-to-end but settle() returns fake signatures instead of touching a chain.
export const SIMULATION = !process.env.TREASURY_SECRET_KEY;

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
