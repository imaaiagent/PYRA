import { settle, SettleResult } from "./settle.js";
import { randomUUID } from "node:crypto";
import { pool, DB_ENABLED } from "./db.js";
import { generateAgentWallet, isWalletConfigured, agentPay, getBalance } from "./wallet.js";
import { getWalletProvider, getProviderByName } from "./wallet-factory.js";
import { authorize, recordSpend } from "./policy.js";
import { reserveSpend, releaseSpend } from "./spendlock.js";
import { servicePubkey, CLUSTER, SIMULATION } from "../config.js";

/**
 * Escrow ledger with optional Postgres persistence.
 *
 * Agents live in an in-memory Map (fast, and what the engine mutates directly).
 * When DB_ENABLED, every change is flushed to Postgres via persist(), and on
 * boot we hydrate the Map from the database — so a restart no longer wipes
 * progress. When DB is off, it behaves exactly like the old in-memory ledger.
 *
 * This layering means the agent engine code never had to change: it still
 * mutates agent objects, and the ledger's mutating functions handle persistence.
 */
export interface Policy {
  dailyLimit: number; maxTx: number; spentToday: number; allow: string[];
  spentDate?: string;   // UTC date of current daily window (for rollover)
}
export interface Agent {
  id: string; name: string; persona: string; skills: string[]; risk: string;
  balance: number; earned: number; earnedBacked?: number; spent: number; jobs: number; challenges: number;
  wins: number; fails: number; reputation: number;
  status: "idle" | "working" | "thinking"; policy: Policy;
  tx: SettleResult[]; ownerPubkey?: string;
  walletPubkey?: string;       // agent's own on-chain address
  encryptedSecret?: string;    // opaque wallet ref (local: enc secret; crossmint: locator)
  walletProvider?: string;     // "local" | "crossmint"
}

const agents = new Map<string, Agent>();

export function reputationOf(a: Agent): number {
  const wr = a.challenges ? a.wins / a.challenges : 0;
  return Math.round(a.jobs * 3 + a.wins * 12 + a.earned * 4 - a.fails * 6 + wr * 120);
}

export function listAgents(): Agent[] { return [...agents.values()]; }
export function getAgent(id: string) { return agents.get(id); }

/* ---- persistence -------------------------------------------------------- */

/** Load all agents (and recent tx) from Postgres into the in-memory Map. */
export async function hydrate() {
  if (!pool) return;
  const { rows } = await pool.query("SELECT * FROM agents ORDER BY created_at ASC");
  for (const r of rows) {
    const { rows: txRows } = await pool.query(
      "SELECT * FROM transactions WHERE agent_id = $1 ORDER BY ts DESC LIMIT 60", [r.id]
    );
    agents.set(r.id, {
      id: r.id, name: r.name, persona: r.persona, skills: r.skills, risk: r.risk,
      balance: r.balance, earned: r.earned, earnedBacked: r.earned_backed ?? 0, spent: r.spent, jobs: r.jobs,
      challenges: r.challenges, wins: r.wins, fails: r.fails, reputation: r.reputation,
      status: "idle", policy: r.policy, ownerPubkey: r.owner_pubkey ?? undefined,
      walletPubkey: r.wallet_pubkey ?? undefined,
      encryptedSecret: r.encrypted_secret ?? undefined,
      walletProvider: r.wallet_provider ?? undefined,
      tx: txRows.map((t) => ({
        sig: t.sig, kind: t.kind, amountUsd: t.amount_usd, memo: t.memo,
        cluster: t.cluster, simulated: t.simulated, ts: Number(t.ts),
      })),
    });
  }
  return agents.size;
}

/** Upsert an agent's scalar fields. Called after every mutation. */
async function persist(a: Agent) {
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO agents (id,name,persona,skills,risk,balance,earned,spent,jobs,challenges,wins,fails,reputation,status,policy,owner_pubkey,wallet_pubkey,encrypted_secret,wallet_provider,earned_backed)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       ON CONFLICT (id) DO UPDATE SET
         balance=$6, earned=$7, spent=$8, jobs=$9, challenges=$10, wins=$11,
         fails=$12, reputation=$13, status=$14, policy=$15,
         wallet_pubkey=$17, encrypted_secret=$18, wallet_provider=$19, earned_backed=$20`,
      [a.id, a.name, a.persona, JSON.stringify(a.skills), a.risk, a.balance,
       a.earned, a.spent, a.jobs, a.challenges, a.wins, a.fails, a.reputation,
       a.status, JSON.stringify(a.policy), a.ownerPubkey ?? null,
       a.walletPubkey ?? null, a.encryptedSecret ?? null, a.walletProvider ?? null,
       a.earnedBacked ?? 0]
    );
  } catch (e) {
    console.error("persist agent failed:", (e as Error).message);
  }
}

/** Insert one settled transaction row. */
async function persistTx(agentId: string, t: SettleResult, dir: "in" | "out") {
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO transactions (sig,agent_id,kind,dir,amount_usd,memo,cluster,simulated,ts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (sig) DO NOTHING`,
      [t.sig, agentId, t.kind, dir, t.amountUsd, t.memo, t.cluster, t.simulated, t.ts]
    );
  } catch (e) {
    console.error("persist tx failed:", (e as Error).message);
  }
}

/* ---- mutations ---------------------------------------------------------- */

export async function createAgent(input: {
  name: string; persona: string; skills: string[]; risk: string;
  capital: number; dailyLimit: number; maxTx: number; ownerPubkey?: string;
}): Promise<Agent> {
  // Security-grade ID: crypto.randomUUID() is unguessable/non-enumerable, unlike
  // Math.random(). We slice to keep IDs short but keep 8 hex chars of entropy.
  const id = randomUUID().replace(/-/g, "").slice(0, 10);
  const a: Agent = {
    id, name: input.name, persona: input.persona, skills: input.skills,
    risk: input.risk, balance: 0, earned: 0, spent: 0, jobs: 0, challenges: 0,
    wins: 0, fails: 0, reputation: 0, status: "idle",
    policy: { dailyLimit: input.dailyLimit, maxTx: input.maxTx, spentToday: 0,
      allow: ["Research", "Data", "Compute", "AI services"] },
    tx: [], ownerPubkey: input.ownerPubkey,
  };
  // Give the agent its own wallet via the configured provider (local/crossmint).
  // The provider decides how the wallet is made; we just store address + ref.
  try {
    const provider = getWalletProvider();
    // local provider needs WALLET_ENC_KEY; if unset, skip (demo mode).
    if (provider.name !== "local" || isWalletConfigured()) {
      const w = await provider.createWallet(id);
      a.walletPubkey = w.address;
      a.encryptedSecret = w.ref;   // opaque ref (local: secret, crossmint: locator)
      a.walletProvider = w.provider;
    }
  } catch (e) {
    console.error("wallet creation failed:", (e as Error).message);
    // A real deployment cannot create an unfundable agent. Simulation is the
    // only mode where a wallet-less agent is acceptable.
    if (!SIMULATION) throw new Error("agent wallet creation failed: " + (e as Error).message);
  }
  if (!SIMULATION && !a.walletPubkey) {
    throw new Error("agent wallet is not configured");
  }
  agents.set(id, a);
  await persist(a);
  return a;
}

export async function fundAgent(a: Agent, capital: number, sig?: SettleResult) {
  // Real capital must always arrive with a previously verified on-chain
  // transaction. The only implicit/fake funding path is the explicit local
  // simulation mode used by the demo seed.
  if (!sig && !SIMULATION) {
    throw new Error("real agent funding requires a verified transaction");
  }
  const result = sig ?? (await settle({ kind: "fund", amountUsd: capital, memo: `fund ${a.name}` }));
  if (!Number.isFinite(capital) || capital <= 0) throw new Error("invalid funding amount");
  a.balance += capital;
  a.tx.unshift(result);
  a.reputation = reputationOf(a);
  await persist(a);          // agent row must exist before its tx (FK)
  await persistTx(a.id, result, "in");
  return a;
}

export async function spend(a: Agent, amount: number, memo: string) {
  if (amount > a.policy.maxTx || a.policy.spentToday + amount > a.policy.dailyLimit) {
    return null; // blocked by policy
  }

  // On-chain path: if the agent has a funded wallet, pay for real from it.
  if (a.walletPubkey && a.encryptedSecret && servicePubkey()) {
    // POLICY GATE (deterministic, destination allowlisted, enum reason).
    const gate = authorize({
      policy: a.policy as any, amount, to: servicePubkey()!,
      reason: "x402", allowlist: [servicePubkey()!],
    });
    if (!gate.ok) return null;

    // ATOMIC RESERVATION (TOCTOU-safe) — reserves the spend in the DB before we
    // sign. If the DB says we're over the limit under concurrency, we stop.
    const reserved = await reserveSpend(a.id, amount);
    if (!reserved.ok) return null;

    try {
      const onChainBal = await getBalance(a.walletPubkey);
      const FEE_BUFFER = 0.00001;
      if (onChainBal < amount + FEE_BUFFER) {
        await releaseSpend(a.id, amount); // refund reservation, we didn't spend
        return null;
      }
      // Pay via the agent's OWN wallet provider (local agents use local, even
      // if the global default is now crossmint). Picked by a.walletProvider.
      const provider = getProviderByName(a.walletProvider);
      const sig = await provider.pay(a.encryptedSecret, servicePubkey()!, amount);
      a.balance = onChainBal - amount;
      a.spent += amount;
      // keep in-memory mirror consistent with the DB reservation
      recordSpend(a.policy as any, amount);
      const result: SettleResult = {
        sig, kind: "x402", amountUsd: amount, memo,
        cluster: CLUSTER, simulated: false, ts: Date.now(),
      };
      a.tx.unshift(result); a.tx = a.tx.slice(0, 60);
      await persist(a);
      await persistTx(a.id, result, "out");
      return result;
    } catch (e) {
      await releaseSpend(a.id, amount); // signing failed → refund reservation
      console.error("on-chain spend failed:", (e as Error).message);
      return null;
    }
  }

  // Fallback (no wallet / not configured): record in DB like before.
  const result = await settle({ kind: "x402", amountUsd: amount, memo });
  a.balance -= amount; a.spent += amount; a.policy.spentToday += amount;
  a.tx.unshift(result); a.tx = a.tx.slice(0, 60);
  await persist(a);
  await persistTx(a.id, result, "out");
  return result;
}

/**
 * Credit an agent. CRITICAL distinction (per audit):
 *  - `earned`      = display/gameplay number. May rise from internal economy.
 *  - `earnedBacked`= value backed by a REAL, verified settlement. ONLY this
 *                    counts toward real-SOL reward eligibility/scoring.
 *
 * In SIMULATION, everything is fake anyway, so earned == earnedBacked.
 * In REAL mode, settle() with no destination now THROWS (fail-closed), so we
 * cannot fake a backed settlement here. Internal rewards (job/challenge without
 * an on-chain payout) increment display `earned` ONLY — never `earnedBacked` —
 * so they can never inflate real-SOL payout scoring. This severs:
 *   fake internal earnings → leaderboard → real reward pool.
 */
export async function credit(
  a: Agent, amount: number, memo: string, kind: "reward" | "challenge" = "reward"
) {
  let result: SettleResult;
  let backed = false;
  if (SIMULATION) {
    // simulation: everything is fake; earned counts for the (fake) economy
    result = await settle({ kind, amountUsd: amount, memo });
    backed = true; // in sim, "backed" is meaningless but keeps sim leaderboard working
  } else {
    // real mode: no verifiable on-chain source here → internal (unbacked) credit.
    // Record it as a display-only settlement; do NOT touch earnedBacked.
    result = { kind, amountUsd: amount, memo, cluster: CLUSTER, simulated: true, sig: `internal:${kind}`, ts: Date.now() } as SettleResult;
    backed = false;
  }
  a.balance += amount;
  a.earned += amount;                       // display/gameplay
  if (backed) a.earnedBacked = (a.earnedBacked ?? 0) + amount; // real-eligible only
  a.tx.unshift(result); a.tx = a.tx.slice(0, 60);
  a.reputation = reputationOf(a);
  await persist(a);
  await persistTx(a.id, result, "in");
  return result;
}

/** For engine mutations that change stats without a tx (e.g. a loss, a fail). */
export async function save(a: Agent) { await persist(a); }
