import { pool as db } from "./db.js";

/**
 * Atomic per-agent spend reservation (TOCTOU protection).
 *
 * The invariant we must hold under concurrency:
 *   spentToday + amount <= dailyLimit
 *
 * A read-then-write (check in JS, then update) races: two concurrent payments
 * can both read the same spentToday and both pass. We instead do a SINGLE
 * conditional UPDATE and let Postgres enforce it atomically:
 *
 *   UPDATE agents
 *   SET policy = jsonb_set(policy, '{spentToday}', new_value)
 *   WHERE (policy->>'spentToday')::float8 + $amount <= (policy->>'dailyLimit')::float8
 *     AND $amount <= (policy->>'maxTx')::float8
 *
 * If it affects 1 row, the spend is RESERVED (already recorded). If 0 rows, the
 * limit would be exceeded and the caller must not sign. Because it's one
 * statement, concurrent callers serialize on the row and only the permitted
 * total succeeds.
 *
 * reserveSpend() must be called BEFORE signing. If signing later fails, call
 * releaseSpend() to refund the reservation.
 */

export interface ReserveResult { ok: boolean; reason?: string; }

export async function reserveSpend(agentId: string, amount: number): Promise<ReserveResult> {
  if (!(amount > 0) || !isFinite(amount)) return { ok: false, reason: "invalid amount" };

  if (!db) {
    // No DB (local dev): cannot guarantee atomicity across instances; caller
    // falls back to the in-memory policy gate. Flagged in the readiness report.
    return { ok: true, reason: "no-db (in-memory policy only)" };
  }

  // Roll the daily window if the date changed, atomically, then reserve.
  const today = new Date().toISOString().slice(0, 10);
  const r = await db.query(
    `UPDATE agents
     SET policy = jsonb_set(
        jsonb_set(
          policy,
          '{spentToday}',
          to_jsonb(
            CASE WHEN policy->>'spentDate' = $2
                 THEN (policy->>'spentToday')::float8 + $3
                 ELSE $3 END
          )
        ),
        '{spentDate}', to_jsonb($2::text)
     )
     WHERE id = $1
       AND $3 <= (policy->>'maxTx')::float8
       AND (
         CASE WHEN policy->>'spentDate' = $2
              THEN (policy->>'spentToday')::float8
              ELSE 0 END
       ) + $3 <= (policy->>'dailyLimit')::float8`,
    [agentId, today, amount]
  );

  if ((r.rowCount ?? 0) === 1) return { ok: true };
  return { ok: false, reason: "over policy limit (atomic check failed)" };
}

/** Refund a reservation if signing failed after reserveSpend() succeeded. */
export async function releaseSpend(agentId: string, amount: number): Promise<void> {
  if (!db) return;
  await db.query(
    `UPDATE agents
     SET policy = jsonb_set(policy, '{spentToday}',
        to_jsonb(GREATEST(0, (policy->>'spentToday')::float8 - $2)))
     WHERE id = $1`,
    [agentId, amount]
  );
}
