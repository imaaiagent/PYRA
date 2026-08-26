import {
  Connection, Keypair, PublicKey, LAMPORTS_PER_SOL,
  SystemProgram, Transaction,
} from "@solana/web3.js";
import crypto from "node:crypto";
import { RPC_URL, CLUSTER } from "../config.js";

/**
 * Per-agent Solana wallets (non-custodial for the USER).
 *
 * Model:
 *  - Each agent gets its OWN generated keypair (its own on-chain address).
 *  - The user funds an agent by transferring SOL from their own wallet
 *    (Phantom) to the agent's address — that transfer is signed by the USER,
 *    manually. The server never touches the user's key.
 *  - The agent then works autonomously, signing its own small payments with
 *    its own key (that key lives on the server so the agent can act without a
 *    human every few seconds).
 *  - Withdrawals (agent -> user) are built here but must be user-confirmed;
 *    money only leaves an agent back to its owner on an explicit request.
 *
 * Security posture (honest):
 *  - User's main wallet is never at risk — server never holds that key.
 *  - Agent keys ARE on the server (required for autonomy). If the server is
 *    compromised, only agent balances are exposed — keep them small. The user's
 *    wallet and withdrawals (manual) are unaffected.
 *  - Agent secret keys are encrypted at rest with WALLET_ENC_KEY (AES-256-GCM).
 *    Set a strong WALLET_ENC_KEY in env; without it we refuse to persist keys.
 */

let connection: Connection | null = null;
function conn() {
  if (!connection) connection = new Connection(RPC_URL, "confirmed");
  return connection;
}

/* ---- encryption at rest ------------------------------------------------- */
function encKey(): Buffer | null {
  const raw = process.env.WALLET_ENC_KEY;
  if (!raw) return null;
  // derive a 32-byte key from whatever the user set
  return crypto.createHash("sha256").update(raw).digest();
}

export function encryptSecret(secret: Uint8Array): string {
  const key = encKey();
  if (!key) throw new Error("WALLET_ENC_KEY not set — refusing to store agent key");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(Buffer.from(secret)), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("hex"), tag.toString("hex"), enc.toString("hex")].join(":");
}

export function decryptSecret(blob: string): Uint8Array {
  const key = encKey();
  if (!key) throw new Error("WALLET_ENC_KEY not set");
  const [ivh, tagh, ench] = blob.split(":");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivh, "hex"));
  decipher.setAuthTag(Buffer.from(tagh, "hex"));
  return new Uint8Array(Buffer.concat([decipher.update(Buffer.from(ench, "hex")), decipher.final()]));
}

/* ---- wallet lifecycle --------------------------------------------------- */
export interface NewWallet { pubkey: string; encryptedSecret: string; }

/** Generate a fresh keypair for an agent. Returns pubkey + encrypted secret. */
export function generateAgentWallet(): NewWallet {
  const kp = Keypair.generate();
  return {
    pubkey: kp.publicKey.toBase58(),
    encryptedSecret: encryptSecret(kp.secretKey),
  };
}

function keypairFrom(encryptedSecret: string): Keypair {
  return Keypair.fromSecretKey(decryptSecret(encryptedSecret));
}

/** Read an agent's real on-chain SOL balance. */
export async function getBalance(pubkey: string): Promise<number> {
  try {
    const lamports = await conn().getBalance(new PublicKey(pubkey));
    return lamports / LAMPORTS_PER_SOL;
  } catch {
    return 0;
  }
}

/**
 * Agent pays out from its OWN wallet (autonomous). In dev/devnet this signs with
 * the agent's local (DB-encrypted) key via the guarded factory. In PRODUCTION
 * this FAILS CLOSED: per-agent local keys are precisely the model KMS replaces,
 * so a local agent-key signature is forbidden on mainnet. Migrating per-agent
 * custody to a KMS/managed-wallet backend is a documented prerequisite (report).
 */
export async function agentPay(
  encryptedSecret: string, toPubkey: string, sol: number
): Promise<string> {
  const { getLocalSignerOrThrow } = await import("./signer-factory.js");
  const secret = decryptSecret(encryptedSecret);
  const signer = getLocalSignerOrThrow(secret); // throws in production
  const lamports = Math.round(sol * LAMPORTS_PER_SOL);
  const res = await signer.transfer({
    from: signer.publicKey(), to: toPubkey, lamports, reason: "agent-pay",
  });
  return res.sig;
}

/**
 * Withdrawal (agent -> owner). Same guard: dev/devnet uses the local agent key
 * via the factory; production fails closed pending KMS-backed agent custody.
 */
export async function withdrawToOwner(
  encryptedSecret: string, ownerPubkey: string
): Promise<{ sig: string; sol: number }> {
  const { getLocalSignerOrThrow } = await import("./signer-factory.js");
  const secret = decryptSecret(encryptedSecret);
  const signer = getLocalSignerOrThrow(secret); // throws in production
  const bal = await conn().getBalance(new PublicKey(signer.publicKey()));
  const FEE_BUFFER = 5000;
  const send = bal - FEE_BUFFER;
  if (send <= 0) throw new Error("nothing to withdraw");
  const res = await signer.transfer({
    from: signer.publicKey(), to: ownerPubkey, lamports: send, reason: "withdraw",
  });
  return { sig: res.sig, sol: send / LAMPORTS_PER_SOL };
}

export const isWalletConfigured = () => !!process.env.WALLET_ENC_KEY;
