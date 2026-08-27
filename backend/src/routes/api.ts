import { Router } from "express";
import {
  listAgents, getAgent, createAgent, fundAgent, reputationOf,
} from "../services/ledger.js";
import { listJobs } from "../services/verifier.js";
import { getPrice } from "../services/price.js";
import { listChallenges } from "../services/challenges.js";
import { getBalance, withdrawToOwner, isWalletConfigured } from "../services/wallet.js";
import { poolStatus, topAgents, runMonthlyPayout } from "../services/rewardpool.js";
import { explorerTx, CLUSTER, SIMULATION } from "../config.js";
import { verifyAgentFunding, usdToLamports } from "../services/funding.js";

export const api = Router();

api.get("/health", (_req, res) => {
  res.json({ ok: true, cluster: CLUSTER, simulation: SIMULATION });
});

api.get("/agents", (_req, res) => {
  res.json(listAgents().map(withDerived));
});

api.get("/agents/:id", (req, res) => {
  const a = getAgent(req.params.id);
  if (!a) return res.status(404).json({ error: "not found" });
  res.json({ ...withDerived(a), tx: a.tx.map((t) => ({ ...t, explorer: explorerTx(t.sig) })) });
});

api.post("/agents", async (req, res) => {
  const { name, persona, skills, risk, capital, dailyLimit, maxTx, ownerPubkey } = req.body ?? {};
  if (!name || !Array.isArray(skills) || !skills.length) {
    return res.status(400).json({ error: "name and skills required" });
  }
  if (!ownerPubkey) return res.status(400).json({ error: "ownerPubkey required" });
  try {
    // The owner address must be a real Solana public key. Merely claiming an
    // address in JSON is never enough to credit capital.
    const { PublicKey } = await import("@solana/web3.js");
    new PublicKey(ownerPubkey);
    const capitalUsd = Number(capital);
    const daily = Number(dailyLimit);
    const max = Number(maxTx);
    if (!Number.isFinite(capitalUsd) || capitalUsd <= 0 ||
        !Number.isFinite(daily) || daily <= 0 ||
        !Number.isFinite(max) || max <= 0) {
      return res.status(400).json({ error: "capital, dailyLimit and maxTx must be positive numbers" });
    }
    const fundingLamports = usdToLamports(capitalUsd);
    const a = await createAgent({
      name: String(name).slice(0, 14), persona: persona ?? "Analytical",
      skills, risk: risk ?? "Medium",
      capital: capitalUsd, dailyLimit: daily, maxTx: max,
      ownerPubkey: String(ownerPubkey),
    });

    // IMPORTANT: creation never credits capital. The client must sign a real
    // SOL transfer to the generated agent wallet, then call /fund.
    res.status(201).json({
      ...withDerived(a),
      funding: {
        requiredUsd: capitalUsd,
        requiredLamports: fundingLamports,
        agentPubkey: a.walletPubkey ?? null,
        cluster: CLUSTER,
      },
    });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

api.post("/agents/:id/fund", async (req, res) => {
  const a = getAgent(req.params.id);
  if (!a) return res.status(404).json({ error: "not found" });
  if (!a.ownerPubkey || !a.walletPubkey) {
    return res.status(400).json({ error: "agent has no owner or wallet" });
  }

  const signature = String(req.body?.signature ?? "");
  const capital = Number(req.body?.capital);
  if (!Number.isFinite(capital) || capital <= 0) {
    return res.status(400).json({ error: "capital must be a positive number" });
  }

  try {
    const expectedLamports = usdToLamports(capital);
    const check = await verifyAgentFunding(
      signature, a.ownerPubkey, a.walletPubkey, expectedLamports,
    );
    if (!check.ok) return res.status(400).json({ error: check.reason });

    // ATOMIC claim + credit in one DB transaction (fixes claim/credit atomicity).
    const { claimAndCreditFunding } = await import("../services/funding.js");
    const { pool } = await import("../services/db.js");
    if (pool) {
      const r = await claimAndCreditFunding(
        pool, signature, a.id, a.walletPubkey, check.amountUsd!,
      );
      if (!r.ok && r.alreadyUsed) return res.status(409).json({ error: r.reason });
      if (!r.ok) return res.status(400).json({ error: r.reason });
      // reflect the committed DB state in the in-memory agent
      a.balance += check.amountUsd!;
      a.earned += check.amountUsd!;
      a.earnedBacked = (a.earnedBacked ?? 0) + check.amountUsd!; // funding IS backed
      a.reputation = reputationOf(a);
    } else {
      // no DB (dev): fall back to the non-atomic path
      await fundAgent(a, check.amountUsd!, {
        sig: signature, kind: "fund", amountUsd: check.amountUsd!,
        memo: `fund ${a.name}`, cluster: CLUSTER, simulated: false, ts: Date.now(),
      });
      a.earnedBacked = (a.earnedBacked ?? 0) + check.amountUsd!;
    }
    res.json(withDerived(a));
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

api.get("/jobs", (_req, res) => res.json(listJobs()));

api.get("/price", async (_req, res) => {
  res.json(await getPrice());
});

api.get("/challenges", (_req, res) => res.json(listChallenges()));

// Reward pool status: accrued (1% rake), platform revenue (2%), last payout.
api.get("/rewards/pool", async (_req, res) => {
  const status = await poolStatus();
  res.json(status);
});

// Current top agents by overall score (the monthly-reward leaderboard).
api.get("/rewards/top", (_req, res) => {
  const top = topAgents(50).map((t, i) => ({
    rank: i + 1, id: t.agent.id, name: t.agent.name,
    score: Math.round(t.score),
    profit: t.agent.earned - t.agent.spent,
    wins: t.agent.wins, reputation: t.agent.reputation,
  }));
  res.json(top);
});

// Trigger the monthly payout. Protected by ADMIN_KEY at the edge AND re-checked
// inside runMonthlyPayout (defense in depth — the service never trusts the caller).
api.post("/rewards/payout", async (req, res) => {
  const key = req.header("X-Admin-Key");
  if (!process.env.ADMIN_KEY || key !== process.env.ADMIN_KEY) {
    return res.status(403).json({ error: "forbidden" });
  }
  const force = req.query.force === "1";
  const result = await runMonthlyPayout(force, key);
  res.json(result);
});

api.get("/leaderboard", (_req, res) => {
  const ranked = listAgents()
    .map(withDerived)
    .sort((a, b) => b.profit - a.profit);
  res.json(ranked);
});

function withDerived(a: any) {
  const profit = a.earned - a.spent;
  const winRate = a.challenges ? (a.wins / a.challenges) * 100 : 0;
  // NEVER send the encrypted secret to the client.
  const { encryptedSecret, ...safe } = a;
  return { ...safe, profit, winRate };
}

/* ---- per-agent wallet endpoints ---------------------------------------- */

// Agent's on-chain address + live balance. The client shows this so the user
// can fund the agent by sending SOL to it from their own wallet (Phantom).
api.get("/agents/:id/wallet", async (req, res) => {
  const a = getAgent(req.params.id);
  if (!a) return res.status(404).json({ error: "not found" });
  if (!a.walletPubkey) return res.status(400).json({ error: "agent has no wallet (WALLET_ENC_KEY not set)" });
  const onChain = await getBalance(a.walletPubkey);
  res.json({ pubkey: a.walletPubkey, balance: onChain, cluster: CLUSTER });
});

// Withdraw agent funds back to the owner. This is the ONLY path that moves money
// OUT of an agent. Destination is FIXED to the agent's recorded ownerPubkey —
// it is NOT taken from the request body, so a caller cannot redirect funds to an
// arbitrary address. (A production hardening step adds an owner signature to
// prove control before allowing withdrawal at all; noted in the readiness report.)
api.post("/agents/:id/withdraw", async (req, res) => {
  const a = getAgent(req.params.id);
  if (!a) return res.status(404).json({ error: "not found" });
  if (!a.walletPubkey || !a.encryptedSecret) {
    return res.status(400).json({ error: "agent has no wallet" });
  }
  // Destination is the agent's OWN recorded owner, never the request body.
  const to = a.ownerPubkey;
  if (!to) return res.status(400).json({ error: "agent has no recorded owner; cannot withdraw" });

  // FIX #2: withdrawal is a privileged, state-changing action. Knowing the agent
  // id must NOT be enough to trigger it. The owner proves control by signing a
  // withdrawal message with their wallet key; we verify that ed25519 signature
  // against the recorded owner pubkey before doing anything.
  //
  // Expected body: { signature: base58, message: string, ts: number }
  //  - message must be the exact challenge string for this agent+timestamp
  //  - ts must be recent (anti-replay window)
  const { signature, message, ts } = req.body ?? {};
  if (!signature || !message || !ts) {
    return res.status(401).json({
      error: "withdrawal requires an owner signature",
      sign_this: `pyra-withdraw:${a.id}:<unix_ms>`,
      note: "Sign this message (with the current unix ms) using the owner wallet, then resend { signature, message, ts }.",
    });
  }
  // message must match the exact expected format for THIS agent + ts
  const expected = `pyra-withdraw:${a.id}:${ts}`;
  if (message !== expected) {
    return res.status(401).json({ error: "message does not match expected challenge" });
  }
  // anti-replay: ts within ±5 minutes
  const now = Date.now();
  if (typeof ts !== "number" || Math.abs(now - ts) > 5 * 60 * 1000) {
    return res.status(401).json({ error: "stale or invalid timestamp" });
  }
  // verify the ed25519 signature against the owner's pubkey
  try {
    const nacl = (await import("tweetnacl")).default;
    const bs58 = (await import("bs58")).default;
    const { PublicKey } = await import("@solana/web3.js");
    const ok = nacl.sign.detached.verify(
      new TextEncoder().encode(message),
      bs58.decode(String(signature)),
      new PublicKey(to).toBytes(),
    );
    if (!ok) return res.status(403).json({ error: "invalid owner signature" });
  } catch (e) {
    return res.status(400).json({ error: "signature verification failed: " + (e as Error).message });
  }

  // one withdrawal per signature (anti-replay, atomic)
  try {
    const { claimSignature } = await import("../services/replay.js");
    const claimed = await claimSignature(`withdraw-sig:${signature}`, "withdraw-auth", 0);
    if (!claimed) return res.status(409).json({ error: "this withdrawal signature was already used" });
  } catch { /* if no DB, skip idempotency (dev only) */ }

  try {
    const { getProviderByName } = await import("../services/wallet-factory.js");
    const result = await getProviderByName(a.walletProvider).withdraw(a.encryptedSecret, to);
    res.json({ ...result, explorer: explorerTx(result.sig), to });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

