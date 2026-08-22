import { Router } from "express";
import {
  listAgents, getAgent, createAgent, fundAgent,
} from "../services/ledger.js";
import { listJobs } from "../services/verifier.js";
import { getPrice } from "../services/price.js";
import { listChallenges } from "../services/challenges.js";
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
  return { ...a, profit, winRate };
}
