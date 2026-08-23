import { pool as db } from "./db.js";

/**
 * Durable replay / idempotency protection.
 *
 * Backed by the `used_payments` table (PRIMARY KEY on signature). The check and
 * the claim are a SINGLE atomic statement:
 *
 *   INSERT ... ON CONFLICT (signature) DO NOTHING
 *
 * If the insert affected a row, THIS caller claimed the signature first. If it
 * affected zero rows, someone already used it. This is race-free across
 * concurrent requests and across process restarts / multiple instances, because
 * Postgres enforces the uniqueness, not application memory.
 *
 * Falls back to an in-memory Set only when there is no database (local dev),
 * with a clear caveat that that mode is NOT restart-safe.
 */

const memFallback = new Set<string>();

/**
 * Atomically claim a signature. Returns true if THIS caller claimed it (i.e.
 * it had not been used before), false if it was already used.
 */
export async function claimSignature(
  signature: string,
  purpose: string,
  amountUsd?: number
): Promise<boolean> {
  if (!db) {
    if (memFallback.has(signature)) return false;
    memFallback.add(signature);
    return true;
  }
  const r = await db.query(
    `INSERT INTO used_payments (signature, purpose, amount_usd)
     VALUES ($1, $2, $3)
     ON CONFLICT (signature) DO NOTHING`,
    [signature, purpose, amountUsd ?? null]
  );
  // rowCount === 1 means we inserted (claimed); 0 means it already existed.
  return r.rowCount === 1;
}

/** Read-only check (no claim). Prefer claimSignature() for the actual guard. */
export async function isUsed(signature: string): Promise<boolean> {
  if (!db) return memFallback.has(signature);
  const r = await db.query("SELECT 1 FROM used_payments WHERE signature = $1", [signature]);
  return (r.rowCount ?? 0) > 0;
}
