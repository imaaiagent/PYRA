import {
  Connection, PublicKey, Transaction, VersionedTransaction,
} from "@solana/web3.js";
import { KMSClient, SignCommand, GetPublicKeyCommand } from "@aws-sdk/client-kms";
import type { TransactionSigner, SignRequest, SignResult } from "./signer.js";
import { RPC_URL } from "../config.js";

/**
 * Production KMS signer (AWS KMS, Ed25519 / EdDSA).
 *
 * AWS KMS added native Ed25519 signing (key spec ECC_NIST_EDWARDS25519,
 * SigningAlgorithm EDDSA) in Nov 2025, which is exactly what Solana needs. The
 * private key is generated inside KMS hardware and NEVER leaves it — this class
 * only ever sends the message bytes to KMS and receives back a 64-byte
 * signature. No secret key ever enters this process.
 *
 * === WHAT THE APP LEARNS: nothing about key storage ===================
 * Business logic depends only on the TransactionSigner interface. This class
 * knows about AWS; nothing above the interface does.
 *
 * === MANUAL CONFIG REQUIRED (documented, not faked) ===================
 * Create an Ed25519 signing key in KMS:
 *   aws kms create-key --key-spec ECC_NIST_EDWARDS25519 --key-usage SIGN_VERIFY
 * Then set:
 *   KMS_KEY_ID           = the key id/arn
 *   AWS_REGION           = e.g. us-east-1
 *   AWS credentials      = via IAM role (preferred) or standard AWS env/SDK chain
 * The KMS key's public key IS the agent/treasury Solana address (derived below).
 * Funds must be sent to that derived address.
 *
 * NOTE: this file is implemented against the real KMS Sign API but has NOT been
 * exercised end-to-end here (no AWS credentials in this environment). It must be
 * validated against a real KMS key on devnet before mainnet — see readiness
 * report, "manual steps".
 */

const SIGN_TIMEOUT_MS = 8000;

let connection: Connection | null = null;
function conn() {
  if (!connection) connection = new Connection(RPC_URL, "confirmed");
  return connection;
}

export class KmsSigner implements TransactionSigner {
  #kms: KMSClient;
  #keyId: string;
  #cachedPubkey: PublicKey | null = null;

  constructor(keyId = process.env.KMS_KEY_ID, region = process.env.AWS_REGION) {
    if (!keyId) throw new Error("KMS_KEY_ID not configured — fail closed");
    if (!region) throw new Error("AWS_REGION not configured — fail closed");
    this.#keyId = keyId;
    this.#kms = new KMSClient({ region, maxAttempts: 2 });
  }

  /** Fetch the Ed25519 public key from KMS and derive the Solana address.
   *  KMS returns the public key in DER (SubjectPublicKeyInfo); the raw 32-byte
   *  Ed25519 key is the trailing 32 bytes. */
  async loadPublicKey(): Promise<PublicKey> {
    if (this.#cachedPubkey) return this.#cachedPubkey;
    const out = await this.#withTimeout(this.#kms.send(new GetPublicKeyCommand({ KeyId: this.#keyId })));
    if (!out.PublicKey) throw new Error("KMS returned no public key");
    const der = Buffer.from(out.PublicKey);
    const raw = der.subarray(der.length - 32); // last 32 bytes = raw ed25519 key
    this.#cachedPubkey = new PublicKey(raw);
    return this.#cachedPubkey;
  }

  publicKey(): string {
    if (!this.#cachedPubkey) throw new Error("call loadPublicKey() before publicKey()");
    return this.#cachedPubkey.toBase58();
  }

  /** Sign arbitrary message bytes via KMS (returns 64-byte ed25519 signature). */
  async #signMessage(message: Uint8Array): Promise<Uint8Array> {
    const out = await this.#withTimeout(this.#kms.send(new SignCommand({
      KeyId: this.#keyId,
      Message: message,
      MessageType: "RAW",
      // The installed @aws-sdk/client-kms typings may predate the Nov 2025 EdDSA
      // launch, so the "EDDSA" literal isn't in the enum yet. The KMS API accepts
      // it at runtime for ECC_NIST_EDWARDS25519 keys. Cast narrowly + document.
      SigningAlgorithm: "EDDSA" as any,
    })));
    if (!out.Signature) throw new Error("KMS returned no signature (fail closed)");
    return new Uint8Array(out.Signature);
  }

  async transfer(req: SignRequest): Promise<SignResult> {
    const pk = await this.loadPublicKey();
    if (req.from !== pk.toBase58()) throw new Error("signer/from mismatch");

    const { SystemProgram } = await import("@solana/web3.js");
    const c = conn();
    const { blockhash } = await c.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: pk, recentBlockhash: blockhash }).add(
      SystemProgram.transfer({
        fromPubkey: pk, toPubkey: new PublicKey(req.to), lamports: req.lamports,
      })
    );
    // Sign the serialized message with KMS, attach the signature, submit.
    const msg = tx.serializeMessage();
    const sig = await this.#signMessage(msg);
    tx.addSignature(pk, Buffer.from(sig));
    if (!tx.verifySignatures()) throw new Error("signature verification failed (fail closed)");
    const txid = await c.sendRawTransaction(tx.serialize());
    await c.confirmTransaction(txid, "confirmed");
    return { sig: txid, from: req.from, to: req.to, lamports: req.lamports };
  }

  #withTimeout<T>(p: Promise<T>): Promise<T> {
    return Promise.race([
      p,
      new Promise<T>((_, rej) => setTimeout(() => rej(new Error("KMS timeout (fail closed)")), SIGN_TIMEOUT_MS)),
    ]);
  }
}
