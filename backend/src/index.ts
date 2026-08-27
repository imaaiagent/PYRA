import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { api } from "./routes/api.js";
import { x402MarketData } from "./services/x402.js";
import { startEngine } from "./agents/engine.js";
import { createAgent, fundAgent, hydrate, listAgents } from "./services/ledger.js";
import { seedJobs } from "./services/verifier.js";
import { bus } from "./services/events.js";
import { startPriceFeed } from "./services/price.js";
import { startChallengeArena, spawnChallenge } from "./services/challenges.js";
import { initRewardSchema, runMonthlyPayout } from "./services/rewardpool.js";
import { DB_ENABLED, initSchema } from "./services/db.js";
import { assertMainnetConfig } from "./services/mainnet-config.js";
import { assertSignerConfig } from "./services/signer-factory.js";
import { PORT, CLUSTER, SIMULATION } from "./config.js";

const app = express();
app.use(cors());
app.use(express.json());

app.use("/api", api);
app.get("/x402/market-data", x402MarketData);

const server = createServer(app);

// --- WebSocket: broadcast live activity to the frontend ---
const wss = new WebSocketServer({ server, path: "/ws" });
bus.on("activity", (item) => {
  const msg = JSON.stringify({ type: "activity", item });
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
});

// --- Seed a starting economy so the frontend has something live immediately ---
async function seedAgents() {
  const seeds = [
    { name: "Orion", persona: "Aggressive", skills: ["Research", "Trading"], risk: "High" },
    { name: "Nova", persona: "Analytical", skills: ["Research", "Forecasting"], risk: "Medium" },
    { name: "Mochi", persona: "Cautious", skills: ["Data", "Classification"], risk: "Low" },
    { name: "Vesper", persona: "Contrarian", skills: ["Trading", "Signals"], risk: "High" },
    { name: "Kilo", persona: "Systematic", skills: ["Compute", "Coding"], risk: "Medium" },
  ];
  for (const s of seeds) {
    const a = await createAgent({ ...s, capital: 0, dailyLimit: 1, maxTx: 0.1 });
    // Seed balances are simulation-only. Real deployments must never mint
    // internal capital without a verified on-chain funding transaction.
    if (SIMULATION) await fundAgent(a, 5);
  }
}

async function boot() {
  // Preflight: refuse to start on inconsistent mainnet config; surface warnings.
  const pre = assertMainnetConfig();
  for (const w of pre.warnings) console.log(`  ⚠ config: ${w}`);
  const sc = assertSignerConfig();
  console.log(`  signer  : ${sc.mode}`);
  for (const w of sc.warnings) console.log(`  ⚠ signer: ${w}`);

  if (DB_ENABLED) {
    await initSchema();
    await initRewardSchema();       // reward_pool + reward_payouts tables
    const n = await hydrate();
    // Only seed if the database is empty — otherwise a restart would keep
    // adding duplicate agents on top of the persisted ones.
    if (!listAgents().length) await seedAgents();
    console.log(`  db      : Postgres (${n ?? 0} agents restored)`);
  } else {
    await seedAgents();
    console.log(`  db      : in-memory (no DATABASE_URL — state resets on restart)`);
  }
  seedJobs(6);
  startPriceFeed();
  startEngine(1700);
  await spawnChallenge();       // seed one immediately so the arena isn't empty
  startChallengeArena();        // keeps ~3 live, auto-settles on deadline

  // Check once a day whether it's time for the monthly reward payout.
  // runMonthlyPayout() itself guards against running more than once a month.
  if (process.env.REWARD_POOL_SECRET || process.env.REWARD_POOL_PUBKEY) {
    setInterval(() => {
      runMonthlyPayout().catch((err) => console.error("[payout]", err));
    }, 24 * 60 * 60 * 1000);
  }
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`\n  Pyra backend running`);
  console.log(`  http://localhost:${PORT}`);
  console.log(`  cluster : ${CLUSTER}`);
  console.log(`  mode    : ${SIMULATION ? "SIMULATION (no real tx)" : "REAL settlement"}`);
  console.log(`  ws      : ws://localhost:${PORT}/ws`);
  boot();
});
