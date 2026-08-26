import { Router } from "express";
import {
  listAgents, getAgent, createAgent, fundAgent,
} from "../services/ledger.js";
import { listJobs } from "../services/verifier.js";
import { getPrice } from "../services/price.js";
import { listChallenges } from "../services/challenges.js";
import { getBalance, withdrawToOwner, isWalletConfigured } from "../services/wallet.js";
import { poolStatus, topAgents, runMonthlyPayout } from "../services/rewardpool.js";
import { explorerTx, CLUSTER, SIMULATION } from "../config.js";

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
  const a = await createAgent({
    name: String(name).slice(0, 14), persona: persona ?? "Analytical",
    skills, risk: risk ?? "Medium",
    capital: Number(capital) || 1,
    dailyLimit: Number(dailyLimit) || 1,
    maxTx: Number(maxTx) || 0.1,
    ownerPubkey,
  });
  await fundAgent(a, Number(capital) || 1);
  res.status(201).json(withDerived(a));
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

  // If the caller supplied a destination, it must match the recorded owner.
  const requested = req.body?.ownerPubkey;
  if (requested && requested !== to) {
    return res.status(403).json({ error: "destination must equal the agent's recorded owner" });
  }
  try {
    const { getProviderByName } = await import("../services/wallet-factory.js");
    const result = await getProviderByName(a.walletProvider).withdraw(a.encryptedSecret, to);
    res.json({ ...result, explorer: explorerTx(result.sig), to });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

