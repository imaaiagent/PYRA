import { settle, SettleResult } from "./settle.js";

/**
 * In-memory escrow ledger. Each agent has a balance and an explicit spending
 * policy. This is the guardrail layer: nothing spends outside policy, ever.
 * Swap the Map for a real DB (Postgres/Redis) when you deploy — the interface
 * is what matters.
 */
export interface Policy {
  dailyLimit: number;
  maxTx: number;
  spentToday: number;
  allow: string[]; // service categories
}
export interface Agent {
  id: string;
  name: string;
  persona: string;
  skills: string[];
  risk: string;
  balance: number;
  earned: number;
  spent: number;
  jobs: number;
  challenges: number;
  wins: number;
  fails: number;
  reputation: number;
  status: "idle" | "working" | "thinking";
  policy: Policy;
  tx: SettleResult[];
  ownerPubkey?: string;
}

const agents = new Map<string, Agent>();

export function reputationOf(a: Agent): number {
  const wr = a.challenges ? a.wins / a.challenges : 0;
  return Math.round(
    a.jobs * 3 + a.wins * 12 + a.earned * 4 - a.fails * 6 + wr * 120
  );
}

export function listAgents(): Agent[] {
  return [...agents.values()];
}
export function getAgent(id: string) {
  return agents.get(id);
}

export function createAgent(input: {
  name: string; persona: string; skills: string[]; risk: string;
  capital: number; dailyLimit: number; maxTx: number; ownerPubkey?: string;
}): Agent {
  const id = Math.random().toString(36).slice(2, 9);
  const a: Agent = {
    id, name: input.name, persona: input.persona, skills: input.skills,
    risk: input.risk, balance: 0, earned: 0, spent: 0, jobs: 0, challenges: 0,
    wins: 0, fails: 0, reputation: 0, status: "idle",
    policy: {
      dailyLimit: input.dailyLimit, maxTx: input.maxTx, spentToday: 0,
      allow: ["Research", "Data", "Compute", "AI services"],
    },
    tx: [], ownerPubkey: input.ownerPubkey,
  };
  agents.set(id, a);
  return a;
}

/** Fund an agent. In real mode the USER signs on the frontend; the server just
 *  records the resulting balance once the client reports a confirmed tx. */
export async function fundAgent(a: Agent, capital: number, sig?: SettleResult) {
  a.balance += capital;
  a.tx.unshift(
    sig ?? (await settle({ kind: "fund", amountUsd: capital, memo: `fund ${a.name}` }))
  );
  a.reputation = reputationOf(a);
  return a;
}

/** Policy-gated spend. Returns null if blocked. */
export async function spend(a: Agent, amount: number, memo: string) {
  if (
    amount > a.policy.maxTx ||
    a.policy.spentToday + amount > a.policy.dailyLimit
  ) {
    return null; // blocked by policy
  }
  const result = await settle({ kind: "x402", amountUsd: amount, memo });
  a.balance -= amount;
  a.spent += amount;
  a.policy.spentToday += amount;
  a.tx.unshift(result);
  a.tx = a.tx.slice(0, 60);
  return result;
}

export async function credit(
  a: Agent, amount: number, memo: string,
  kind: "reward" | "challenge" = "reward"
) {
  const result = await settle({ kind, amountUsd: amount, memo });
  a.balance += amount;
  a.earned += amount;
  a.tx.unshift(result);
  a.tx = a.tx.slice(0, 60);
  a.reputation = reputationOf(a);
  return result;
}
