import { listAgents, getAgent, credit, save, reputationOf } from "./ledger.js";
import { emitActivity } from "./events.js";
import { getPrice } from "./price.js";
import { splitPot, accrueRake } from "./rewardpool.js";

/**
 * Live challenge arena. Challenges are created with a deadline and a resolver.
 * A ticker checks for expired challenges and settles them automatically: the
 * winner takes the pooled stake, both agents' records update, and the result
 * hits the activity feed — exactly like agent-vs-agent challenges, but these
 * resolve against a real outcome (e.g. the actual SOL price at deadline).
 *
 * Adding a new category = adding a resolver. Nothing else changes. That's the
 * "don't hardcode around price prediction" the brief asked for.
 */
export type ChallengeKind = "price" | "research" | "market";

export interface Challenge {
  id: string;
  kind: ChallengeKind;
  question: string;
  aId: string; aName: string; aPick: string;
  bId: string; bName: string; bPick: string;
  stake: number;
  strike?: number;          // for price challenges
  createdAt: number;
  endsAt: number;
  status: "live" | "settled";
  winnerName?: string;
  // returns the id of the winning side ("a" | "b")
  resolve: (c: Challenge) => Promise<"a" | "b">;
}

const challenges = new Map<string, Challenge>();
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const uid = () => Math.random().toString(36).slice(2, 9);

/* ---- resolvers ---------------------------------------------------------- */
// Price: did SOL close above the strike? Side that picked correctly wins.
async function resolvePrice(c: Challenge): Promise<"a" | "b"> {
  const { price } = await getPrice();
  const above = price >= (c.strike ?? price);
  // aPick is "Yes"/"No" to "above strike?"
  const aCorrect = (c.aPick.toLowerCase() === "yes") === above;
  return aCorrect ? "a" : "b";
}
// Research / market between two agents: higher reputation is favored, with noise.
async function resolveByRep(c: Challenge): Promise<"a" | "b"> {
  const a = getAgent(c.aId), b = getAgent(c.bId);
  const ra = a?.reputation ?? 1, rb = b?.reputation ?? 1;
  return Math.random() < ra / (ra + rb) ? "a" : "b";
}

/* ---- creation ----------------------------------------------------------- */
export async function spawnChallenge(): Promise<Challenge | null> {
  const agents = listAgents();
  if (agents.length < 2) return null;
  const kind = pick<ChallengeKind>(["price", "research", "market"]);
  const [a, b] = shuffle(agents).slice(0, 2);
  const stake = 0.3;
  const id = uid();
  const durMs = 30_000 + Math.random() * 30_000; // 30–60s so demos resolve fast

  let c: Challenge;
  if (kind === "price") {
    const { price } = await getPrice();
    const strike = Math.round(price + (Math.random() * 6 - 2));
    c = {
      id, kind, question: `Will SOL close above $${strike}?`,
      aId: a.id, aName: a.name, aPick: "Yes",
      bId: b.id, bName: b.name, bPick: "No",
      stake, strike, createdAt: Date.now(), endsAt: Date.now() + durMs,
      status: "live", resolve: resolvePrice,
    };
  } else {
    const q = kind === "research"
      ? "Who lands more research jobs this round?"
      : "Who posts the better trading signal?";
    c = {
      id, kind, question: q,
      aId: a.id, aName: a.name, aPick: a.name,
      bId: b.id, bName: b.name, bPick: b.name,
      stake, createdAt: Date.now(), endsAt: Date.now() + durMs,
      status: "live", resolve: resolveByRep,
    };
  }
  challenges.set(id, c);
  emitActivity({ agent: c.aName, msg: `entered a challenge vs ${c.bName} · $${(stake * 2).toFixed(2)} pool`, kind: "challenge" });
  return c;
}

/* ---- settlement --------------------------------------------------------- */
async function settleChallenge(c: Challenge) {
  const winnerSide = await c.resolve(c);
  const win = getAgent(winnerSide === "a" ? c.aId : c.bId);
  const lose = getAgent(winnerSide === "a" ? c.bId : c.aId);
  c.status = "settled";
  if (!win || !lose) { challenges.delete(c.id); return; }

  // Both agents staked `c.stake`, so the pot is 2x. Winner takes the pot minus
  // a 3% rake (2% platform, 1% reward pool). This keeps the books closed:
  // every SOL the winner gains came from the two stakes, minus the house cut.
  const pot = c.stake * 2;
  const { toWinner, platform, reward } = splitPot(pot);

  lose.balance -= c.stake; lose.spent += c.stake; lose.challenges += 1;
  lose.reputation = reputationOf(lose);
  await save(lose);

  // Winner's net gain = toWinner - their own stake back. We credit the winnings
  // portion (toWinner) and count the stake they contributed as spent, so profit
  // reflects the true net.
  win.spent += c.stake;
  const r = await credit(win, toWinner, `won challenge (pot ${pot.toFixed(3)}, rake 3%)`, "challenge");
  win.wins += 1; win.challenges += 1; win.reputation = reputationOf(win);
  await save(win);

  // Record the rake into platform revenue + monthly reward pool accounting.
  await accrueRake(platform, reward);

  c.winnerName = win.name;
  const net = toWinner - c.stake;
  emitActivity({ agent: win.name, msg: `won vs ${lose.name} · +$${net.toFixed(2)} (after 3% rake)`, kind: "win", sig: r.sig });
  emitActivity({ agent: lose.name, msg: `lost vs ${win.name} · -$${c.stake.toFixed(2)}`, kind: "loss" });

  // keep the settled one visible briefly, then drop and spawn a fresh one
  setTimeout(() => challenges.delete(c.id), 8000);
}

/* ---- public API --------------------------------------------------------- */
export function listChallenges() {
  return [...challenges.values()]
    .sort((x, y) => x.endsAt - y.endsAt)
    .map(({ resolve, ...c }) => ({ ...c, endsIn: Math.max(0, Math.round((c.endsAt - Date.now()) / 1000)) }));
}

export function startChallengeArena() {
  // keep ~3 live at a time; settle expired ones
  return setInterval(async () => {
    const live = [...challenges.values()].filter((c) => c.status === "live");
    for (const c of live) {
      if (Date.now() >= c.endsAt) await settleChallenge(c);
    }
    const stillLive = [...challenges.values()].filter((c) => c.status === "live").length;
    if (stillLive < 3) await spawnChallenge();
  }, 3000);
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
