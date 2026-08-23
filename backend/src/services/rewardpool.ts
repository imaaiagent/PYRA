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
 * The reward pool is held in a dedicated wallet (REWARD_POOL_SECRET). Monthly,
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
export async function runMonthlyPayout(force = false): Promise<{ ran: boolean; reason?: string; total?: number; recipients?: number }> {
  if (!db) return { ran: false, reason: "no database" };
  const secret = process.env.REWARD_POOL_SECRET;
  if (!secret) return { ran: false, reason: "REWARD_POOL_SECRET not set" };

  // once per month unless forced
  const { rows } = await db.query("SELECT last_payout FROM reward_pool WHERE id = 1");
  const last = rows[0]?.last_payout ? new Date(rows[0].last_payout) : null;
  const now = new Date();
  if (!force && last && last.getUTCFullYear() === now.getUTCFullYear() && last.getUTCMonth() === now.getUTCMonth()) {
    return { ran: false, reason: "already paid this month" };
  }

  // how much is actually in the reward-pool wallet on-chain
  const { Keypair } = await import("@solana/web3.js");
  const kp = secret.trim().startsWith("[")
    ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret)))
    : null;
  if (!kp) return { ran: false, reason: "REWARD_POOL_SECRET must be a JSON array" };
  const poolPubkey = kp.publicKey.toBase58();
  const balance = await getBalance(poolPubkey);
  const FEE_RESERVE = 0.001; // leave room for 50 tx fees
  const distributable = balance - FEE_RESERVE;
  if (distributable <= 0) return { ran: false, reason: "reward pool wallet empty" };

  const winners = topAgents(50).filter((w) => w.agent.walletPubkey);
  if (!winners.length) return { ran: false, reason: "no eligible agents with wallets" };

  // rank-weighted shares: weight = (N - rank + 1)
  const N = winners.length;
  const totalWeight = (N * (N + 1)) / 2;
  const detail: any[] = [];
  let paid = 0;

  for (let i = 0; i < winners.length; i++) {
    const w = winners[i];
    const weight = N - i;
    const share = distributable * (weight / totalWeight);
    if (share < 0.000005) continue; // skip dust
    try {
      const sig = await sendFromPool(kp, w.agent.walletPubkey!, share);
      detail.push({ agent: w.agent.name, rank: i + 1, share, sig });
      paid += share;
    } catch (e) {
      detail.push({ agent: w.agent.name, rank: i + 1, error: (e as Error).message });
    }
  }

  await db.query(
    `UPDATE reward_pool SET accrued = 0, last_payout = now() WHERE id = 1`
  );
  await db.query(
    `INSERT INTO reward_payouts (ts, total, recipients, detail) VALUES ($1,$2,$3,$4)`,
    [Date.now(), paid, detail.length, JSON.stringify(detail)]
  );
  return { ran: true, total: paid, recipients: detail.length };
}

// send SOL from the reward-pool keypair directly (not an agent key)
async function sendFromPool(kp: any, toPubkey: string, sol: number): Promise<string> {
  const { Connection, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } = await import("@solana/web3.js");
  const { RPC_URL } = await import("../config.js");
  const conn = new Connection(RPC_URL, "confirmed");
  const lamports = Math.round(sol * LAMPORTS_PER_SOL);
  const tx = new Transaction().add(SystemProgram.transfer({
    fromPubkey: kp.publicKey, toPubkey: new PublicKey(toPubkey), lamports,
  }));
  const sig = await conn.sendTransaction(tx, [kp]);
  await conn.confirmTransaction(sig, "confirmed");
  return sig;
}
