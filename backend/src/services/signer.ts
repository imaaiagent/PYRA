import {
  Connection, Keypair, PublicKey, Transaction,
} from "@solana/web3.js";
import { RPC_URL } from "../config.js";

/**
 * Signer boundary.
 *
 * Business logic (ledger, engine, rewardpool) MUST depend on this interface and
 * NEVER on a raw Keypair. This is the single seam where signing authority lives.
 * Today it's backed by LocalKeypairSigner (keys from encrypted DB / env). In
 * production it is swapped for a KMS/HSM-backed signer WITHOUT touching any
 * business logic.
 *
 * === PRODUCTION HARDENING BOUNDARY ===================================
 * Everything below this line that touches Keypair.secretKey is the part that
 * a KMS migration replaces. Nothing above the interface changes.
 * ====================================================================
 */

export interface SignRequest {
  from: string;        // signer pubkey (agent / treasury / pool)
  to: string;          // destination pubkey
  lamports: number;
  reason: string;      // audit trail
}

export interface SignResult {
  sig: string;
  from: string;
  to: string;
  lamports: number;
}

export interface TransactionSigner {
  /** Returns the pubkey this signer controls (does NOT expose the secret). */
  publicKey(): string;
  /** Sign + submit a bounded transfer. Implementations MUST NOT accept a raw
   *  transaction from the caller — only a validated {to, lamports} request —
   *  so callers can never smuggle arbitrary instructions past the boundary. */
  transfer(req: SignRequest): Promise<SignResult>;
}

let connection: Connection | null = null;
function conn() {
  if (!connection) connection = new Connection(RPC_URL, "confirmed");
  return connection;
}

/**
 * Local signer — holds a Keypair in memory (from encrypted DB or env). This is
 * the TEMPORARY implementation. It is intentionally the ONLY class that ever
 * sees secretKey. Replace with KmsSigner for production; callers are unaffected.
 */
export class LocalKeypairSigner implements TransactionSigner {
  // private so no caller can read the secret off the instance
  #kp: Keypair;
  constructor(secretKey: Uint8Array) {
    this.#kp = Keypair.fromSecretKey(secretKey);
  }
  publicKey(): string {
    return this.#kp.publicKey.toBase58();
  }
  async transfer(req: SignRequest): Promise<SignResult> {
    // The signer itself refuses to send from an account it doesn't control.
    if (req.from !== this.publicKey()) {
      throw new Error("signer/from mismatch");
    }
    const { SystemProgram } = await import("@solana/web3.js");
    const tx = new Transaction().add(SystemProgram.transfer({
      fromPubkey: this.#kp.publicKey,
      toPubkey: new PublicKey(req.to),
      lamports: req.lamports,
    }));
    const sig = await conn().sendTransaction(tx, [this.#kp]);
    await conn().confirmTransaction(sig, "confirmed");
    return { sig, from: req.from, to: req.to, lamports: req.lamports };
  }
}

/**
 * KMS signer stub — the production target. Deliberately throws so nobody
 * accidentally ships mainnet thinking KMS is wired when it isn't. A real
 * implementation calls out to AWS/GCP KMS or an HSM to sign, and the raw key
 * never enters this process.
 */
export class KmsSigner implements TransactionSigner {
  publicKey(): string {
    throw new Error("KmsSigner not implemented — production hardening required");
  }
  async transfer(_req: SignRequest): Promise<SignResult> {
    throw new Error("KmsSigner not implemented — production hardening required");
  }
}
