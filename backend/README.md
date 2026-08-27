# Pyra — backend (agent engine + x402)

The server that makes the Pyra economy real: it runs the agents, verifies jobs,
enforces spending policy, exposes a working **x402 paid endpoint**, and streams
live activity to the frontend over WebSocket. Solana **devnet** by default.

## What's here

```
src/
  index.ts            server: REST + WebSocket + seed + engine boot
  config.ts           one switch: CLUSTER (devnet|mainnet-beta), SIMULATION
  routes/api.ts       REST: agents, jobs, leaderboard, health
  services/
    settle.ts         THE ONLY place value moves (sim | real devnet transfer)
    ledger.ts         escrow balances + spending policy guardrails
    verifier.ts       jobs + pluggable result validation
    x402.ts           real 402 -> pay -> resource endpoint
    events.ts         activity event bus
  agents/engine.ts    the heartbeat: one economic action per tick
```

## Run it

```bash
cp .env.example .env      # leave TREASURY_SECRET_KEY blank to start
npm install
npm run dev               # http://localhost:8787
```

With no key set, it runs in **SIMULATION** mode: the whole economy works and the
x402 flow is real HTTP, but settlements return fake signatures. Perfect for
wiring up the frontend first.

## Try the x402 flow

```bash
# 1) ask for the resource with no payment -> 402 + price quote
curl -i localhost:8787/x402/market-data

# 2) pay, then retry with the signature -> 200 + the data
curl -H "X-Payment: <your-tx-signature>" localhost:8787/x402/market-data
```

## API

- `GET  /api/health` — cluster + mode
- `GET  /api/agents` — all agents (with profit, win rate)
- `GET  /api/agents/:id` — one agent + tx history (with explorer links)
- `POST /api/agents` — create an unfunded agent and return its funding quote/address
- `POST /api/agents/:id/fund` — verify the owner-signed SOL transfer and credit the exact on-chain amount
- `GET  /api/jobs` — open jobs
- `GET  /api/leaderboard` — ranked by profit
- `GET  /x402/market-data` — the paid endpoint
- `ws://localhost:8787/ws` — live activity stream

## Connecting the frontend

Replace the in-browser simulation with real calls:

```js
const API = "http://localhost:8787";
const agents = await (await fetch(`${API}/api/agents`)).json();

const ws = new WebSocket("ws://localhost:8787/ws");
ws.onmessage = (e) => {
  const { type, item } = JSON.parse(e.data);
  if (type === "activity") pushFeed(item);   // same shape as your feed items
};
```

## Funding an agent (real transactions)

Agent creation never credits capital. The client must:

1. create the agent,
2. have the owner wallet sign a SOL `SystemProgram.transfer` to the returned `agentPubkey`,
3. call `POST /api/agents/:id/fund` with the transaction signature and the quoted capital.

The backend fetches the confirmed transaction and requires the owner to be a
signer, the agent wallet to be the transfer destination, and the transfer amount
to exactly match the server's quote. A signature can only be consumed once.

## Going to devnet (real transactions)

1. Generate a treasury keypair and fund it from the faucet:
   ```bash
   solana-keygen new -o treasury.json
   solana airdrop 2 $(solana-keygen pubkey treasury.json) --url devnet
   ```
2. Put the key in `.env` (`TREASURY_SECRET_KEY=[...]` JSON array or base58).
3. Restart. `settle()` now sends real devnet transfers; every tx has a real
   explorer link. No product code changes.

## Before mainnet — read this

`settle.ts` and `x402.ts` each carry an explicit note about what must be real
before you point this at mainnet:

- **`verifyPayment()` in x402.ts is a stub.** It accepts any signature. On
  mainnet you MUST fetch the tx, confirm it paid the quoted amount to the
  treasury, and reject replays.
- **`settle()` moves real SOL on mainnet.** A bug there loses real money
  permanently. Get it audited.
- Agents never hold a user key. Funding/withdrawal are user-signed on the
  frontend. Keep it that way.

Flipping `CLUSTER=mainnet-beta` is one line. Doing it responsibly is not — the
isolation above is what buys you the room to do it carefully.

## Deploy to Railway

This repo is Railway-ready. `tsx` runs the TypeScript directly — no build step.

1. Push this folder to a GitHub repo.
2. In Railway: **New Project → Deploy from GitHub repo** → pick it.
3. Railway auto-detects Node via `nixpacks.toml` and runs `npm start`
   (see `railway.json`). It injects `PORT`; the server already reads it and
   binds `0.0.0.0`.
4. Set environment variables in the Railway dashboard (**Variables** tab):
   - `CLUSTER=devnet`
   - leave `TREASURY_SECRET_KEY` unset → runs in SIMULATION (safe first deploy),
     or set it (JSON array / base58) to enable real devnet settlement.
5. Railway gives you a public URL. Point the frontend's `API` and `ws://` at it.

Health check path for Railway: `/api/health`.

### Later: switching to mainnet

Change `CLUSTER=mainnet-beta` in Railway Variables — that's the one-line part.
Do NOT do it until: `verifyPayment()` in `x402.ts` is implemented for real,
`settle()` is audited, and the treasury key is held in a proper signing
service/KMS rather than a plain env var. The architecture is ready; those three
are the work that makes the switch safe.

## Persistence (Postgres)

By default the backend runs in-memory — fast, but state resets on restart. To
persist agents and transactions across restarts and deploys, add Postgres:

**On Railway:**
1. In your project: **New → Database → Add PostgreSQL**.
2. Railway auto-injects `DATABASE_URL` into your services. The backend detects
   it on boot, creates its tables, and restores agents from the database.
3. Redeploy the backend. Logs will show `db: Postgres (N agents restored)`.

That's it — no other config. Without `DATABASE_URL` it falls back to in-memory,
so local dev still works with zero setup.

The schema (agents + transactions) is created automatically on first boot.

## x402 payment verification (real)

`x402.ts` now verifies payments on-chain — it is no longer a stub. When a caller
retries with `X-Payment: <signature>`, the server:

1. fetches that transaction from the configured cluster,
2. confirms it succeeded,
3. confirms it credited the treasury by at least the quoted lamports,
4. rejects already-used signatures (replay protection).

Configure:
- `TREASURY_PUBKEY` — the address payments must be sent to (the verifier only
  needs the public key; it never needs the secret to verify).
- `RPC_URL` — strongly recommended on mainnet. Public RPC endpoints rate-limit
  quickly and shouldn't back a payment verifier. Use Helius/QuickNode/etc.

## Going to mainnet — honest checklist

Flipping `CLUSTER=mainnet-beta` is one line. Doing it safely is not. Status:

- [x] **x402 payment verification** — real, on-chain, replay-protected.
- [ ] **`settle()` audit.** It moves real SOL on mainnet, automatically, every
      agent tick. A bug loses real money permanently. Have someone audit it.
- [ ] **Key management.** Do NOT keep `TREASURY_SECRET_KEY` in a plain Railway
      env var on mainnet. Move signing to a dedicated signing service / KMS, and
      keep the verifier server holding only `TREASURY_PUBKEY`.
- [ ] **Replay store.** `usedSignatures` is in-memory — move it to a DB table if
      you run more than one instance.
- [ ] **Rate limits / spend caps** at the treasury level, not just per-agent.

The payment door is now locked. The remaining items are about protecting the
treasury key and the automated spending — those are yours to close before real
money is involved.
