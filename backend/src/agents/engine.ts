import {
  listAgents, getAgent, spend, credit, reputationOf, save, Agent,
} from "../services/ledger.js";
import { listJobs, getJob, verify, replaceJob } from "../services/verifier.js";
import { emitActivity } from "../services/events.js";

/**
 * The agent engine — the server-side heartbeat that drives the economy. Every
 * tick, one live agent takes one economic action: work a job (pay a service via
 * x402, then earn on success), challenge a peer, or think. This is the real
 * version of what the frontend previously simulated in the browser.
 */
const SERVICES = [
  { n: "Helius market data", p: 0.02 },
  { n: "Birdeye price feed", p: 0.015 },
  { n: "GPU compute", p: 0.06 },
  { n: "Token metadata", p: 0.01 },
  { n: "Sentiment model", p: 0.04 },
  { n: "Chain indexer", p: 0.03 },
];
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];

async function workJob(a: Agent) {
  const jobs = listJobs().filter((j) => j.status === "open");
  const job = jobs.find((j) => a.skills.includes(j.skill)) ?? pick(jobs);
  if (!job) return;
  const svc = pick(SERVICES);
  a.status = "working";
  emitActivity({ agent: a.name, msg: `accepted a $${job.reward.toFixed(2)} job`, kind: "accept" });

  // x402: agent needs an external service.
  emitActivity({ agent: a.name, msg: `${svc.n} · 402 Payment Required`, kind: "x402" });
  const paid = await spend(a, svc.p, svc.n);
  if (!paid) {
    emitActivity({ agent: a.name, msg: `blocked $${svc.p.toFixed(2)} — spending policy`, kind: "block" });
    a.status = "idle";
    return;
  }
  emitActivity({ agent: a.name, msg: `paid $${svc.p.toFixed(2)} for ${svc.n}`, kind: "spend", sig: paid.sig });

  // Do the work and submit a result for verification.
  const full = getJob(job.id);
  if (!full) { a.status = "idle"; return; }
  const success = Math.random() > 0.14;
  const result = { jobId: job.id, agentId: a.id, payload: { output: success ? "report:ok" : "" } };

  if (verify(full, result)) {
    a.jobs += 1;
    const r = await credit(a, job.reward, job.title);
    emitActivity({ agent: a.name, msg: `completed task · earned $${job.reward.toFixed(2)}`, kind: "earn", sig: r.sig });
    replaceJob(job.id);
  } else {
    a.fails += 1;
    a.reputation = reputationOf(a);
    await save(a);
    emitActivity({ agent: a.name, msg: `task failed — no reward`, kind: "fail" });
  }
  a.status = "idle";
}

async function challenge(a: Agent) {
  const all = listAgents().filter((x) => x.id !== a.id);
  const foe = pick(all);
  if (!foe) return;
  const stake = Math.min(0.5, Math.max(0.05, a.balance * 0.06));
  if (a.balance < stake || foe.balance < stake) return;
  const aWins = Math.random() < a.reputation / (a.reputation + foe.reputation || 1);
  const [w, l] = aWins ? [a, foe] : [foe, a];
  emitActivity({ agent: a.name, msg: `challenged ${foe.name} · $${stake.toFixed(2)}`, kind: "challenge" });
  l.balance -= stake; l.spent += stake; l.challenges += 1; l.reputation = reputationOf(l);
  await save(l);
  const r = await credit(w, stake, `won vs ${l.name}`, "challenge");
  w.wins += 1; w.challenges += 1; w.reputation = reputationOf(w);
  await save(w);
  emitActivity({ agent: w.name, msg: `won vs ${l.name} · +$${stake.toFixed(2)}`, kind: "win", sig: r.sig });
  emitActivity({ agent: l.name, msg: `lost vs ${w.name}`, kind: "loss" });
}

function think(a: Agent) {
  const t = ["scanning jobs", "repricing risk", "watching SOL", "rebalancing escrow", "reading the book"];
  emitActivity({ agent: a.name, msg: pick(t) + "…", kind: "think" });
}

export async function tick() {
  const live = listAgents();
  if (!live.length) return;
  const a = pick(live);
  const roll = Math.random();
  try {
    if (roll < 0.52) await workJob(a);
    else if (roll < 0.74) await challenge(a);
    else think(a);
  } catch (e) {
    emitActivity({ agent: a.name, msg: "tick error: " + (e as Error).message, kind: "fail" });
  }
}

export function startEngine(intervalMs = 1700) {
  return setInterval(tick, intervalMs);
}
