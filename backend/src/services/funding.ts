import { Connection, ParsedTransactionWithMeta, PublicKey } from "@solana/web3.js";
import { CLUSTER, RPC_URL } from "../config.js";
import { claimSignature } from "./replay.js";

// Keep the same demo conversion used by the existing economy. In production,
// replace this with a server-side quote/price source and persist the quote.
export const USD_PER_SOL = 210;

let connection: Connection | null = null;
function conn() {
  if (!connection) connection = new Connection(RPC_URL, "confirmed");
  return connection;
}

export interface FundingVerification {
  ok: boolean;
  reason?: string;
  lamports?: number;
  amountUsd?: number;
}

/**
 * Verify that a user-signed Solana transaction actually funded the agent wallet.
 * The caller's requested `capital` is only a quote: the chain transaction is
 * the source of truth. We require an exact lamport amount to avoid accidental
 * or malicious over-crediting.
 */
export async function verifyAgentFunding(
  signature: string,
  ownerPubkey: string,
  agentPubkey: string,
  expectedLamports: number,
): Promise<FundingVerification> {
  if (!signature || !/^[1-9A-HJ-NP-Za-km-z]{64,128}$/.test(signature)) {
    return { ok: false, reason: "invalid transaction signature" };
  }

  let owner: PublicKey;
  let agent: PublicKey;
  try {
    owner = new PublicKey(ownerPubkey);
    agent = new PublicKey(agentPubkey);
  } catch {
    return { ok: false, reason: "invalid owner or agent pubkey" };
  }

  if (!Number.isSafeInteger(expectedLamports) || expectedLamports <= 0) {
    return { ok: false, reason: "invalid funding quote" };
  }

  let tx: ParsedTransactionWithMeta | null;
  try {
    tx = await conn().getParsedTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: "confirmed",
    });
  } catch (e) {
    return { ok: false, reason: "could not fetch funding transaction: " + (e as Error).message };
  }

  if (!tx) return { ok: false, reason: "funding transaction not found or not yet confirmed" };
  if (tx.meta?.err) return { ok: false, reason: "funding transaction failed on-chain" };

  const signedByOwner = tx.transaction.message.accountKeys.some(
    (k) => k.pubkey.equals(owner) && k.signer,
  );
  if (!signedByOwner) return { ok: false, reason: "owner wallet did not sign the funding transaction" };

  let transferred = 0;
  for (const instruction of tx.transaction.message.instructions) {
    const parsed = (instruction as any).parsed;
    if ((instruction as any).program !== "system" || parsed?.type !== "transfer") continue;
    const info = parsed.info as { source?: string; destination?: string; lamports?: number };
    if (info.source !== owner.toBase58() || info.destination !== agent.toBase58()) continue;
    const lam = info.lamports;
    if (typeof lam !== "number" || !Number.isSafeInteger(lam) || lam <= 0) {
      return { ok: false, reason: "invalid system transfer amount" };
    }
    transferred += lam;
  }

  if (transferred !== expectedLamports) {
    return {
      ok: false,
      reason: `funding amount mismatch: received ${transferred} lamports, expected ${expectedLamports}`,
    };
  }

  // NOTE: verification does NOT claim the signature anymore. Claiming + crediting
  // now happen together in one DB transaction (see claimAndCreditFunding) so a
  // crash can't consume the signature without crediting the balance.
  return {
    ok: true,
    lamports: transferred,
    amountUsd: transferred / 1_000_000_000 * USD_PER_SOL,
  };
}

/**
 * Atomically claim the funding signature AND credit the agent's balance in a
 * single DB transaction. Either both happen or neither does — fixing the
 * claim/credit atomicity gap (a crash between the two would otherwise consume
 * the signature without crediting).
 *
 * Returns { ok, alreadyUsed } — alreadyUsed=true means the signature was already
 * consumed (idempotent: safe to retry).
 */
export async function claimAndCreditFunding(
  db: any,
  signature: string,
  agentId: string,
  agentPubkey: string,
  amountUsd: number,
): Promise<{ ok: boolean; alreadyUsed?: boolean; reason?: string }> {
  if (!db) return { ok: false, reason: "no database" };
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // 1) claim the signature (atomic within the tx)
    const claim = await client.query(
      `INSERT INTO used_payments (signature, purpose, amount_usd)
       VALUES ($1, $2, $3) ON CONFLICT (signature) DO NOTHING`,
      [signature, `agent-funding:${agentPubkey}`, amountUsd],
    );
    if (claim.rowCount !== 1) {
      await client.query("ROLLBACK");
      return { ok: false, alreadyUsed: true, reason: "funding transaction already used" };
    }
    // 2) credit the balance in the SAME transaction
    await client.query(
      `UPDATE agents SET balance = balance + $1, earned = earned + $1 WHERE id = $2`,
      [amountUsd, agentId],
    );
    await client.query("COMMIT");
    return { ok: true };
  } catch (e) {
    await client.query("ROLLBACK");
    return { ok: false, reason: (e as Error).message };
  } finally {
    client.release();
  }
}

export function usdToLamports(amountUsd: number): number {
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) throw new Error("capital must be a positive number");
  const lamports = Math.round((amountUsd / USD_PER_SOL) * 1_000_000_000);
  if (!Number.isSafeInteger(lamports) || lamports <= 0) throw new Error("capital is too large");
  return lamports;
}
