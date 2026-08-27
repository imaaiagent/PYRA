import { pool as db } from "./db.js";
import { listAgents, Agent } from "./ledger.js";
import { agentPay, getBalance } from "./wallet.js";
import { CLUSTER } from "../config.js";

/**
 * Reward pool + rake accounting — the "closed books" layer.
 *
 * Every challenge takes a 3% rake off the pot:
 *   - 2% -> platform (SERVICE_PUBKEY, tracked as platform revenue)
 *   - 1% -> monthly reward pool (accrues, paid out to top-50 agents monthly)
 *
 * The reward pool is held in a dedicated wallet. In production its public address is REWARD_POOL_PUBKEY and signing is KMS-backed. Monthly,
 * a payout distributes it to the top 50 agents ranked by an overall score
 * (reputation + profit + wins). This is where "job rewards" now come from —
 * real accrued rake, not money printed from nowhere.
 *
 * Scoring is "overall": a blend so no single metric dominates.
 */

export const RAKE_TOTAL = 0.03;      // 3% off each challenge pot
export const RAKE_PLATFORM = 0.02;   // 2% to platform
export const RAKE_REWARD = 0.01;     // 1% to monthly reward pool

/** Split a pot's rake. Returns {toWinner, platform, reward}. */
export function splitPot(pot: number) {
  const platform = pot * RAKE_PLATFORM;
  const reward = pot * RAKE_REWARD;
  const toWinner = pot - platform - reward;
  return { toWinner, platform, reward };
}

/** Overall score for ranking. Blend, normalized-ish so none dominates. */
export function overallScore(a: Agent): number {
  const profit = a.earned - a.spent;
  const winRate = a.challenges ? a.wins / a.challenges : 0;
  return (
    a.reputation * 1.0 +
    profit * 40 +          // profit in SOL-ish units, weighted up
    a.wins * 8 +
    winRate * 60
  );
}

/** Current top N agents by overall score. */
export function topAgents(n = 50) {
  return [...listAgents()]
    .map((a) => ({ agent: a, score: overallScore(a) }))
    .sort((x, y) => y.score - x.score)
    .slice(0, n);
}

/* ---- reward pool ledger (accrual tracked in DB) ------------------------- */

export async function initRewardSchema() {
  if (!db) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS reward_pool (
      id INTEGER PRIMARY KEY DEFAULT 1,
      accrued DOUBLE PRECISION NOT NULL DEFAULT 0,
      platform_revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
      last_payout TIMESTAMPTZ,
      CONSTRAINT single_row CHECK (id = 1)
    );
    INSERT INTO reward_pool (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS reward_payouts (
      id SERIAL PRIMARY KEY,
      ts BIGINT NOT NULL,
      total DOUBLE PRECISION NOT NULL,
      recipients INTEGER NOT NULL,
      detail JSONB
    );
  `);
}

/** Record rake from a settled challenge into the accounting. */
export async function accrueRake(platform: number, reward: number) {
  if (!db) return;
  await db.query(
    `UPDATE reward_pool SET accrued = accrued + $1, platform_revenue = platform_revenue + $2 WHERE id = 1`,
    [reward, platform]
  );
}

export async function poolStatus() {
  if (!db) return { accrued: 0, platformRevenue: 0, lastPayout: null };
  const { rows } = await db.query("SELECT accrued, platform_revenue, last_payout FROM reward_pool WHERE id = 1");
  const r = rows[0] ?? {};
  return {
    accrued: r.accrued ?? 0,
    platformRevenue: r.platform_revenue ?? 0,
    lastPayout: r.last_payout ?? null,
  };
}

/**
 * Monthly payout: distribute the reward-pool wallet's balance to the top 50
 * agents, weighted by rank (higher rank = bigger share). Requires
 * REWARD_POOL_SECRET (the wallet holding the accrued 1%).
 *
 * Returns a summary. Safe to call repeatedly — it checks last_payout so it only
 * runs once per calendar month.
 */
export async function runMonthlyPayout(
  force = false,
  adminKey?: string
): Promise<{ ran: boolean; reason?: string; total?: number; recipients?: number }> {
  if (!db) return { ran: false, reason: "no database" };
  const secret = process.env.REWARD_POOL_SECRET;
  const configuredPoolPubkey = process.env.REWARD_POOL_PUBKEY;
  if (!secret && !configuredPoolPubkey) {
    return { ran: false, reason: "REWARD_POOL_PUBKEY is required (REWARD_POOL_SECRET only for simulation)" };
  }

  // Force/manual payout is a privileged action — require explicit admin auth.
  // The scheduled (non-force) path is server-internal and does not use a key.
  if (force) {
    const { authorizeManualPayout } = await import("./policy.js");
    const auth = authorizeManualPayout(adminKey);
    if (!auth.ok) return { ran: false, reason: auth.reason };
  }

  // once per month unless forced
  const { rows } = await db.query("SELECT last_payout FROM reward_pool WHERE id = 1");
  const last = rows[0]?.last_payout ? new Date(rows[0].last_payout) : null;
  const now = new Date();
  if (!force && last && last.getUTCFullYear() === now.getUTCFullYear() && last.getUTCMonth() === now.getUTCMonth()) {
    return { ran: false, reason: "already paid this month" };
  }

  // Pool signer via factory: production → KMS, dev → local key (guarded).
  const { isProduction, getProductionSigner, getLocalSignerOrThrow } = await import("./signer-factory.js");
  const { Keypair } = await import("@solana/web3.js");

  // In production, the pool identity is public configuration only. Never require
  // a plaintext reward-pool private key when KMS is the signer of record.
  let poolSigner: any;
  let poolPubkey: string;
  if (isProduction()) {
    poolPubkey = configuredPoolPubkey ?? "";
    try { new (await import("@solana/web3.js")).PublicKey(poolPubkey); }
    catch { return { ran: false, reason: "REWARD_POOL_PUBKEY is missing/invalid" }; }

    poolSigner = await getProductionSigner();
    const signerAddr = poolSigner.publicKey();
    if (signerAddr !== poolPubkey) {
      return {
        ran: false,
        reason: `reward pool misconfig: KMS signer (${signerAddr}) != REWARD_POOL_PUBKEY (${poolPubkey}). Refusing to pay.`,
      };
    }
  } else {
    if (!secret) return { ran: false, reason: "REWARD_POOL_SECRET required in simulation" };
    const kp = secret.trim().startsWith("[")
      ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret)))
      : null;
    if (!kp) return { ran: false, reason: "REWARD_POOL_SECRET must be a JSON array" };
    poolPubkey = kp.publicKey.toBase58();
    poolSigner = getLocalSignerOrThrow(kp.secretKey);
  }
  const balance = await getBalance(poolPubkey);
  const FEE_RESERVE = 0.001; // leave room for 50 tx fees
  const distributable = balance - FEE_RESERVE;
  if (distributable <= 0) return { ran: false, reason: "reward pool wallet empty" };

  // DEFENSE-IN-DEPTH (fake-capital): even though funding is now verified
  // on-chain, we also require a ranked agent's wallet to actually hold SOL
  // on-chain before it can receive a real-SOL payout. Nobody can fake real
  // lamports in a wallet, so this backstops any internal-balance gaming.
  // DEFENSE-IN-DEPTH + FIX (real-mode fake credit): a ranked agent only
  // qualifies for a real-SOL payout if BOTH:
  //   (a) its wallet actually holds SOL on-chain (nobody can fake real lamports)
  //   (b) it has BACKED earnings (earnedBacked > 0) — value from a verified
  //       settlement, not internal/display-only credit.
  // Together these sever: fake internal earnings → leaderboard → real reward pool.
  const MIN_ONCHAIN_SOL = 0.001;
  const ranked = topAgents(50).filter((w) => w.agent.walletPubkey);
  const winners: typeof ranked = [];
  for (const w of ranked) {
    try {
      const hasBacked = (w.agent.earnedBacked ?? 0) > 0;
      if (!hasBacked) continue; // internal-only earnings never earn real SOL
      if ((await getBalance(w.agent.walletPubkey!)) >= MIN_ONCHAIN_SOL) winners.push(w);
    } catch { /* skip unreadable */ }
  }
  if (!winners.length) return { ran: false, reason: "no eligible agents (need backed earnings + on-chain balance)" };

  // Build the registered-wallet allowlist + payout rules. Destinations MUST be
  // in this set; amounts are capped per-recipient and per-run.
  const { authorizePayout } = await import("./policy.js");
  const { claimSignature } = await import("./replay.js");
  const registeredWallets = new Set(
    topAgents(1000).map((w) => w.agent.walletPubkey!).filter(Boolean)
  );
  const rule = {
    maxPerRecipient: Number(process.env.PAYOUT_MAX_PER_RECIPIENT ?? distributable),
    maxTotal: Number(process.env.PAYOUT_MAX_TOTAL ?? distributable),
  };
  // Unique id for THIS payout run → per-recipient idempotency key.
  const runId = `payout:${now.getUTCFullYear()}-${now.getUTCMonth() + 1}:${Date.now()}`;

  const N = winners.length;
  const totalWeight = (N * (N + 1)) / 2;
  const detail: any[] = [];
  let paid = 0;

  for (let i = 0; i < winners.length; i++) {
    const w = winners[i];
    const dest = w.agent.walletPubkey!;
    const weight = N - i;
    const share = distributable * (weight / totalWeight);
    if (share < 0.000005) continue; // skip dust

    // AUTHORIZE: destination registered, amount within rules, run total capped.
    const authz = authorizePayout({ to: dest, amount: share, registeredWallets, rule, runningTotal: paid });
    if (!authz.ok) { detail.push({ agent: w.agent.name, rank: i + 1, skipped: authz.reason }); continue; }

    // REPLAY: claim a per-recipient idempotency key so a retry/re-entry of this
    // run cannot pay the same agent twice.
    const idemKey = `${runId}:${dest}`;
    const first = await claimSignature(idemKey, "reward-payout", share);
    if (!first) { detail.push({ agent: w.agent.name, rank: i + 1, skipped: "already paid this run" }); continue; }

    try {
      const { LAMPORTS_PER_SOL } = await import("@solana/web3.js");
      const res = await poolSigner.transfer({
        from: poolPubkey, to: dest,
        lamports: Math.round(share * LAMPORTS_PER_SOL), reason: "reward-payout",
      });
      detail.push({ agent: w.agent.name, rank: i + 1, share, sig: res.sig });
      paid += share;
    } catch (e) {
      // NOTE: transfer failed after claiming the idem key. We do NOT release it,
      // because we cannot be certain the tx didn't land; a human reconciles from
      // the recorded detail. Fail-safe = do not risk a double-pay.
      detail.push({ agent: w.agent.name, rank: i + 1, error: (e as Error).message });
    }
  }

  // FIX #4: only decrement `accrued` by what was ACTUALLY paid out, never blindly
  // zero it. If some transfers failed, their share stays accrued for the next run
  // (or human reconciliation from reward_payouts.detail), so the books can't
  // silently diverge from on-chain reality. GREATEST(...,0) guards float drift.
  await db.query(
    `UPDATE reward_pool
       SET accrued = GREATEST(accrued - $1, 0),
           last_payout = CASE WHEN $1 > 0 THEN now() ELSE last_payout END
     WHERE id = 1`,
    [paid]
  );
  await db.query(
    `INSERT INTO reward_payouts (ts, total, recipients, detail) VALUES ($1,$2,$3,$4)`,
    [Date.now(), paid, detail.length, JSON.stringify(detail)]
  );
  return { ran: true, total: paid, recipients: detail.length };
}
