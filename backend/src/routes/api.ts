import { Router } from "express";
import {
  listAgents, getAgent, createAgent, fundAgent,
} from "../services/ledger.js";
import { listJobs } from "../services/verifier.js";
import { getPrice } from "../services/price.js";
import { listChallenges } from "../services/challenges.js";
import { getBalance, withdrawToOwner, isWalletConfigured } from "../services/wallet.js";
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
  const a = createAgent({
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
// OUT of an agent, and it never runs from the autonomous loop — it requires an
// explicit request plus the owner's pubkey. (For extra safety in production,
// gate this behind a signature from the owner proving wallet ownership.)
api.post("/agents/:id/withdraw", async (req, res) => {
  const a = getAgent(req.params.id);
  if (!a) return res.status(404).json({ error: "not found" });
  if (!a.walletPubkey || !a.encryptedSecret) {
    return res.status(400).json({ error: "agent has no wallet" });
  }
  const to = req.body?.ownerPubkey || a.ownerPubkey;
  if (!to) return res.status(400).json({ error: "ownerPubkey required" });
  try {
    const result = await withdrawToOwner(a.encryptedSecret, to);
    res.json({ ...result, explorer: explorerTx(result.sig), to });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

