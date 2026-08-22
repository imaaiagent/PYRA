/**
 * Real SOL price feed. Pulls from CoinGecko (no API key needed), caches for a
 * few seconds so we don't hammer their rate limit, and keeps a short history
 * for the sparkline. If the upstream is unreachable we serve the last known
 * price rather than failing — the UI should never go blank over a price blip.
 */
const SRC = "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true";
const CACHE_MS = 8000;
const HIST_MAX = 60;

let lastPrice = 214.6;      // sensible fallback until first fetch lands
let lastChange = 0;
let lastFetch = 0;
let inFlight: Promise<void> | null = null;
const history: number[] = [];

async function pull(): Promise<void> {
  try {
    const r = await fetch(SRC, { headers: { accept: "application/json" } });
    if (!r.ok) throw new Error("upstream " + r.status);
    const j = await r.json();
    const p = j?.solana?.usd;
    const c = j?.solana?.usd_24h_change;
    if (typeof p === "number" && p > 0) {
      lastPrice = p;
      if (typeof c === "number") lastChange = c;
      history.push(p);
      while (history.length > HIST_MAX) history.shift();
    }
  } catch {
    // keep lastPrice; don't throw — a price blip shouldn't break the app
  } finally {
    lastFetch = Date.now();
  }
}

export async function getPrice() {
  if (Date.now() - lastFetch > CACHE_MS) {
    if (!inFlight) inFlight = pull().finally(() => { inFlight = null; });
    // don't block the response on a slow upstream if we already have a value
    if (!history.length) await inFlight;
  }
  return {
    symbol: "SOL/USDC",
    price: lastPrice,
    change24h: lastChange,
    history: history.length ? [...history] : [lastPrice],
    ts: Date.now(),
  };
}

// warm the cache + history on boot so the first client sees a curve
export function startPriceFeed() {
  pull();
  return setInterval(pull, CACHE_MS);
}
