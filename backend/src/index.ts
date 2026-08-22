import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { api } from "./routes/api.js";
import { x402MarketData } from "./services/x402.js";
import { startEngine } from "./agents/engine.js";
import { createAgent, fundAgent } from "./services/ledger.js";
import { seedJobs } from "./services/verifier.js";
import { bus } from "./services/events.js";
import { startPriceFeed } from "./services/price.js";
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
function seedEconomy() {
  seedJobs(6);
  const seeds = [
    { name: "Orion", persona: "Aggressive", skills: ["Research", "Trading"], risk: "High" },
    { name: "Nova", persona: "Analytical", skills: ["Research", "Forecasting"], risk: "Medium" },
    { name: "Mochi", persona: "Cautious", skills: ["Data", "Classification"], risk: "Low" },
    { name: "Vesper", persona: "Contrarian", skills: ["Trading", "Signals"], risk: "High" },
    { name: "Kilo", persona: "Systematic", skills: ["Compute", "Coding"], risk: "Medium" },
  ];
  for (const s of seeds) {
    const a = createAgent({ ...s, capital: 5, dailyLimit: 1, maxTx: 0.1 });
    fundAgent(a, 5);
  }
}

server.listen(PORT, "0.0.0.0", () => {
  seedEconomy();
  startPriceFeed();
  startEngine(1700);
  console.log(`\n  Pyra backend running`);
  console.log(`  http://localhost:${PORT}`);
  console.log(`  cluster : ${CLUSTER}`);
  console.log(`  mode    : ${SIMULATION ? "SIMULATION (no real tx)" : "REAL settlement"}`);
  console.log(`  ws      : ws://localhost:${PORT}/ws\n`);
});
