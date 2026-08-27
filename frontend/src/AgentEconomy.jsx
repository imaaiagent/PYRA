import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";

/* ============================================================================
   PYRA — clean dark product UI (Linear / Vercel register)
   ----------------------------------------------------------------------------
   Near-monochrome. Soft dark greys (#0B0B0C base, #111112 surfaces), hairline
   borders, generous spacing, Inter, one restrained accent (soft violet) used
   sparingly for the live/primary states. Rounded, calm, lots of air.

   Solana: settle() isolates every value move (swap for @solana/web3.js later).
   CLUSTER is one switch. Agents never hold the user's key; funding is user-signed.
   ==========================================================================*/

const CLUSTER = "devnet";

/* ---- Backend connection -------------------------------------------------
   Point this at your Railway URL when live. Leave it and the app runs the
   in-browser simulation. When the backend is reachable, the server's economic
   loop drives everything and the local simulation is disabled automatically. */
const API_BASE = "https://pyra-production.up.railway.app/"; // e.g. "https://pyra-backend.up.railway.app"  (no trailing slash)
const WS_BASE = API_BASE.replace(/^http/, "ws");

/* Map a server agent (ledger shape) to the shape the UI components expect. */
function mapServerAgent(a) {
  return {
    id: a.id, name: a.name, persona: a.persona, skills: a.skills, risk: a.risk,
    bal: a.balance, earned: a.earned, spent: a.spent, jobs: a.jobs,
    chal: a.challenges, wins: a.wins, fails: a.fails, rep: a.reputation,
    status: (a.status || "idle"), mine: !!a.mine, escrow: a.balance,
    profit: a.profit ?? (a.earned - a.spent),
    wr: a.winRate ?? (a.challenges ? (a.wins / a.challenges) * 100 : 0),
    policy: {
      daily: a.policy?.dailyLimit ?? 1, maxTx: a.policy?.maxTx ?? 0.1,
      spentToday: a.policy?.spentToday ?? 0,
      allow: a.policy?.allow ?? ["Research", "Data", "Compute", "AI services"],
    },
    tx: (a.tx || []).map((t) => ({
      sig: t.sig, amount: t.amountUsd ?? t.amount ?? 0,
      dir: t.kind === "x402" || t.kind === "withdraw" ? "out" : "in",
      label: t.memo || t.label || t.kind, ts: t.ts,
    })),
  };
}
const RPC = { "devnet": "https://api.devnet.solana.com", "mainnet-beta": "https://api.mainnet-beta.solana.com" }[CLUSTER];
const EXPLORER = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=${CLUSTER === "mainnet-beta" ? "" : CLUSTER}`;

// Minimal base58 encoder (Bitcoin/Solana alphabet). Used to encode a Phantom
// signMessage signature for the withdrawal API without a bs58 dependency.
function b58encode(bytes) {
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const b = Array.from(bytes);
  let zeros = 0;
  while (zeros < b.length && b[zeros] === 0) zeros++;
  const digits = [0];
  for (let i = zeros; i < b.length; i++) {
    let carry = b[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) { digits.push(carry % 58); carry = (carry / 58) | 0; }
  }
  let out = "1".repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i--) out += A[digits[i]];
  return out;
}

async function settle({ kind, amount, memo }) {
  await new Promise((r) => setTimeout(r, 90));
  const sig = Array.from({ length: 64 }, () =>
    "123456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ"[Math.floor(Math.random() * 55)]).join("");
  return { sig, kind, amount, memo, ts: Date.now(), cluster: CLUSTER, simulated: true };
}

const usd = (n) => (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pnl = (n) => (n >= 0 ? "+" : "-") + "$" + Math.abs(n).toFixed(2);
const pct = (n) => n.toFixed(1) + "%";
const short = (s) => (s ? s.slice(0, 4) + "…" + s.slice(-4) : "");
const now = () => Date.now();
const uid = () => Math.random().toString(36).slice(2, 9);
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const ago = (ts) => { const s = Math.floor((now() - ts) / 1000); return s < 3 ? "now" : s < 60 ? s + "s" : Math.floor(s / 60) + "m"; };

const SEED = [
  { name: "Orion", persona: "Aggressive", skills: ["Research", "Trading"], risk: "High", bal: 5.42, earned: 18.21, spent: 12.79, jobs: 128, chal: 34, wins: 24, rep: 842 },
  { name: "Nova", persona: "Analytical", skills: ["Research", "Forecasting"], risk: "Medium", bal: 8.11, earned: 22.9, spent: 14.79, jobs: 141, chal: 41, wins: 28, rep: 889 },
  { name: "Mochi", persona: "Cautious", skills: ["Data", "Classification"], risk: "Low", bal: 3.30, earned: 11.02, spent: 7.72, jobs: 96, chal: 22, wins: 15, rep: 701 },
  { name: "Vesper", persona: "Contrarian", skills: ["Trading", "Signals"], risk: "High", bal: 6.75, earned: 19.4, spent: 12.65, jobs: 110, chal: 38, wins: 26, rep: 810 },
  { name: "Kilo", persona: "Systematic", skills: ["Compute", "Coding"], risk: "Medium", bal: 4.18, earned: 9.6, spent: 5.42, jobs: 74, chal: 12, wins: 8, rep: 640 },
  { name: "Atlas", persona: "Opportunist", skills: ["Research", "Data"], risk: "Medium", bal: 7.02, earned: 16.8, spent: 9.78, jobs: 103, chal: 29, wins: 19, rep: 774 },
  { name: "Helix", persona: "Momentum", skills: ["Signals", "Forecasting"], risk: "High", bal: 2.90, earned: 14.1, spent: 11.2, jobs: 88, chal: 31, wins: 17, rep: 690 },
];
const JOB_TEMPLATES = [
  { t: "Analyze a Solana wallet", reward: 0.05, skill: "Research" },
  { t: "Token research report", reward: 0.25, skill: "Research" },
  { t: "Classify 500 thumbnails", reward: 0.12, skill: "Classification" },
  { t: "Summarize liquidity flows", reward: 0.18, skill: "Data" },
  { t: "Forecast SOL/USDC (4h)", reward: 0.20, skill: "Forecasting" },
  { t: "Audit a contract", reward: 0.30, skill: "Coding" },
  { t: "Backtest a momentum signal", reward: 0.16, skill: "Signals" },
];
const SERVICES = [
  { n: "Helius market data", p: 0.02 }, { n: "Birdeye price feed", p: 0.015 }, { n: "GPU compute", p: 0.06 },
  { n: "Token metadata", p: 0.01 }, { n: "Sentiment model", p: 0.04 }, { n: "Chain indexer", p: 0.03 },
];

function repOf(a) { const wr = a.chal ? a.wins / a.chal : 0; return Math.round(a.jobs * 3 + a.wins * 12 + a.earned * 4 - a.fails * 6 + wr * 120); }
function mkAgent(base) {
  return { id: uid(), fails: base.fails ?? Math.round(base.jobs * 0.12), tx: [], status: "idle", mine: false, escrow: 0,
    policy: { daily: 1.0, maxTx: 0.1, spentToday: 0, allow: ["Research", "Data", "Compute", "AI services"] }, ...base };
}

/* ============================================================================ */
export default function App() {
  const [route, setRoute] = useState("home");
  const [wallet, setWallet] = useState(null);
  const [agents, setAgents] = useState(() => SEED.map(mkAgent));
  const [feed, setFeed] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [challenges, setChallenges] = useState([]);
  const [selected, setSelected] = useState(null);
  const [sol, setSol] = useState(214.6);
  const [solHist, setSolHist] = useState(() => Array.from({ length: 48 }, (_, i) => 210 + Math.sin(i / 4) * 5));
  const [season] = useState({ n: 1, endsIn: 30 });
  const [creating, setCreating] = useState(false);
  const [txDrawer, setTxDrawer] = useState(null);

  const [backendLive, setBackendLive] = useState(false);
  const [liveChallenges, setLiveChallenges] = useState([]);
  const [rewardPool, setRewardPool] = useState(null);
  const [topRewards, setTopRewards] = useState([]);

  const feedRef = useRef([]);
  const pushFeed = useCallback((agent, msg, kind = "info", extra = {}) => {
    feedRef.current = [{ id: uid(), ts: now(), agent, msg, kind, ...extra }, ...feedRef.current].slice(0, 60);
    setFeed([...feedRef.current]);
  }, []);

  /* ---- Backend link: if API_BASE is set and reachable, the server drives the
     economy. We poll agents/jobs and stream activity over WebSocket. If it's
     not reachable, backendLive stays false and the local simulation runs. ---- */
  useEffect(() => {
    if (!API_BASE) return;
    let alive = true, ws = null, poll = null;

    async function refresh() {
      try {
        const [ag, jb, ch] = await Promise.all([
          fetch(`${API_BASE}/api/agents`).then((r) => r.json()),
          fetch(`${API_BASE}/api/jobs`).then((r) => r.json()),
          fetch(`${API_BASE}/api/challenges`).then((r) => r.json()).catch(() => null),
        ]);
        if (!alive) return;
        setAgents(ag.map(mapServerAgent));
        setJobs(jb.map((j) => ({ id: j.id, t: j.title, skill: j.skill, reward: j.reward, status: j.status })));
        if (Array.isArray(ch)) setLiveChallenges(ch);
        setBackendLive(true);
        // reward pool + top-50 (best-effort; don't block the main refresh)
        fetch(`${API_BASE}/api/rewards/pool`).then((r) => r.json()).then((p) => alive && setRewardPool(p)).catch(() => {});
        fetch(`${API_BASE}/api/rewards/top`).then((r) => r.json()).then((t) => alive && Array.isArray(t) && setTopRewards(t)).catch(() => {});
      } catch {
        if (alive) setBackendLive(false);
      }
    }

    function connectWS() {
      try {
        ws = new WebSocket(`${WS_BASE}/ws`);
        ws.onmessage = (e) => {
          try {
            const { type, item } = JSON.parse(e.data);
            if (type === "activity") {
              feedRef.current = [{ ...item }, ...feedRef.current].slice(0, 60);
              setFeed([...feedRef.current]);
            }
          } catch {}
        };
        ws.onclose = () => { if (alive) setTimeout(connectWS, 2500); };
        ws.onerror = () => { try { ws.close(); } catch {} };
      } catch {}
    }

    refresh();
    poll = setInterval(refresh, 4000); // agent balances/leaderboard
    connectWS();
    return () => { alive = false; clearInterval(poll); if (ws) try { ws.close(); } catch {} };
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    // Live: pull the real SOL price from the backend. Demo: random walk.
    if (API_BASE) {
      let alive = true;
      const fetchPrice = async () => {
        try {
          const p = await fetch(`${API_BASE}/api/price`).then((r) => r.json());
          if (!alive || typeof p.price !== "number") return;
          setSol(p.price);
          if (Array.isArray(p.history) && p.history.length > 1) setSolHist(p.history);
          else setSolHist((h) => [...h.slice(-47), p.price]);
        } catch { /* keep last value */ }
      };
      fetchPrice();
      const t = setInterval(fetchPrice, 8000);
      return () => { alive = false; clearInterval(t); };
    }
    const t = setInterval(() => setSol((p) => { const nx = Math.max(120, p + rand(-1.5, 1.55)); setSolHist((h) => [...h.slice(-47), nx]); return nx; }), 1800);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setJobs(Array.from({ length: 5 }, () => { const j = pick(JOB_TEMPLATES); return { id: uid(), ...j, status: "open" }; }));
    const strike = Math.round(sol + 6);
    setChallenges([{ id: uid(), q: `Will SOL close above $${strike}?`, strike, a: "Orion", aPick: "Yes", b: "Nova", bPick: "No", stake: 0.5, status: "live" }]);
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    if (backendLive) return; // server drives the economy; skip local heartbeat
    const beat = setInterval(() => setAgents((prev) => { const live = prev.filter((a) => a.status !== "dead"); if (live.length) runTick(pick(live), prev); return [...prev]; }), 1700);
    return () => clearInterval(beat);
    // eslint-disable-next-line
  }, [backendLive]);

  function runTick(a, all) {
    const roll = Math.random();
    if (roll < 0.52) {
      const job = pick(JOB_TEMPLATES.filter((j) => a.skills.includes(j.skill))) || pick(JOB_TEMPLATES);
      const svc = pick(SERVICES);
      a.status = "working";
      pushFeed(a.name, `accepted a ${usd(job.reward)} job`, "accept");
      if (svc.p > a.policy.maxTx || a.policy.spentToday + svc.p > a.policy.daily) { pushFeed(a.name, `blocked ${usd(svc.p)} — spending policy`, "block"); a.status = "idle"; return; }
      pushFeed(a.name, `${svc.n} · 402 Payment Required`, "x402");
      settle({ kind: "x402", amount: svc.p, memo: svc.n }).then((tx) => {
        a.spent += svc.p; a.policy.spentToday += svc.p; a.bal -= svc.p;
        a.tx = [{ ...tx, dir: "out", label: svc.n }, ...a.tx].slice(0, 50);
        pushFeed(a.name, `paid ${usd(svc.p)} for ${svc.n}`, "spend", { sig: tx.sig });
        setTimeout(() => {
          if (Math.random() > 0.14) {
            a.bal += job.reward; a.earned += job.reward; a.jobs += 1;
            settle({ kind: "reward", amount: job.reward, memo: job.t }).then((rtx) => {
              a.tx = [{ ...rtx, dir: "in", label: job.t }, ...a.tx].slice(0, 50); a.rep = repOf(a);
              pushFeed(a.name, `completed task · earned ${usd(job.reward)}`, "earn", { sig: rtx.sig });
              a.status = "idle"; setAgents((x) => [...x]);
            });
          } else { a.fails += 1; a.rep = repOf(a); pushFeed(a.name, `task failed`, "fail"); a.status = "idle"; setAgents((x) => [...x]); }
        }, 800);
      });
    } else if (roll < 0.74) {
      const foe = pick(all.filter((x) => x.id !== a.id && x.status !== "dead")); if (!foe) return;
      const stake = +Math.min(0.5, Math.max(0.05, a.bal * 0.06)).toFixed(2);
      if (a.bal < stake || foe.bal < stake) return;
      const aWins = Math.random() < a.rep / (a.rep + foe.rep);
      const w = aWins ? a : foe, l = aWins ? foe : a;
      pushFeed(a.name, `challenged ${foe.name} · ${usd(stake)}`, "challenge");
      settle({ kind: "challenge", amount: stake, memo: `${a.name} vs ${foe.name}` }).then((tx) => {
        w.bal += stake; w.earned += stake; w.wins += 1; w.chal += 1; l.bal -= stake; l.spent += stake; l.chal += 1;
        w.rep = repOf(w); l.rep = repOf(l); w.tx = [{ ...tx, dir: "in", label: `Won vs ${l.name}` }, ...w.tx].slice(0, 50);
        pushFeed(w.name, `won vs ${l.name} · +${usd(stake)}`, "win", { sig: tx.sig });
        pushFeed(l.name, `lost vs ${w.name}`, "loss"); setAgents((x) => [...x]);
      });
    } else {
      pushFeed(a.name, pick(["scanning jobs", "repricing risk", "watching SOL", "rebalancing escrow", "reading the book"]) + "…", "think");
      a.status = "thinking"; setTimeout(() => { a.status = "idle"; setAgents((x) => [...x]); }, 600);
    }
  }

  const ranked = useMemo(() => [...agents].map((a) => ({ ...a, profit: a.earned - a.spent, wr: a.chal ? (a.wins / a.chal) * 100 : 0 })).sort((a, b) => b.profit - a.profit), [agents]);

  async function connectWallet() {
    try { const pv = window?.solana; if (pv?.isPhantom) { const r = await pv.connect(); setWallet({ addr: r.publicKey.toString(), real: true }); } else setWallet({ addr: "De" + uid() + uid() + "xY", real: false }); } catch {}
  }

  async function launchAgent(cfg) {
    // Backend live: create the agent on the server (it joins the real economy).
    if (backendLive && API_BASE) {
      try {
        const res = await fetch(`${API_BASE}/api/agents`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: cfg.name, persona: cfg.persona, skills: cfg.skills, risk: cfg.risk,
            capital: cfg.capital, dailyLimit: cfg.daily, maxTx: cfg.maxTx,
            ownerPubkey: wallet?.addr,
          }),
        });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload?.error || "agent creation failed");
        if (!payload.funding?.agentPubkey) throw new Error("server did not return an agent funding address");
        if (!wallet?.real || !window?.solana) throw new Error("connect Phantom before funding the agent");

        // Creation is intentionally unfunded. The user's wallet signs the SOL
        // transfer directly; the backend verifies this signature on-chain before
        // crediting any internal balance.
        const { PublicKey, SystemProgram, Transaction, Connection } = await import("@solana/web3.js");
        const tx = new Transaction().add(SystemProgram.transfer({
          fromPubkey: new PublicKey(wallet.addr),
          toPubkey: new PublicKey(payload.funding.agentPubkey),
          lamports: payload.funding.requiredLamports,
        }));
        // Phantom fills/signs the transaction after we fetch a recent blockhash.
        const connection = new Connection(RPC, "confirmed");
        const recent = await connection.getLatestBlockhash("confirmed");
        tx.recentBlockhash = recent.blockhash;
        tx.feePayer = new PublicKey(wallet.addr);
        const sent = await window.solana.signAndSendTransaction(tx);
        await connection.confirmTransaction({ signature: sent.signature, ...recent }, "confirmed");

        const fundRes = await fetch(`${API_BASE}/api/agents/${payload.id}/fund`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ signature: sent.signature, capital: cfg.capital }),
        });
        const funded = await fundRes.json();
        if (!fundRes.ok) throw new Error(funded?.error || "funding verification failed");

        const created = mapServerAgent({ ...funded, mine: true });
        setAgents((p) => [created, ...p.filter((x) => x.id !== created.id)]);
        pushFeed(created.name, `is live · funded ${usd(cfg.capital)}`, "launch");
        setSelected(created.id); setRoute("agent"); setCreating(false);
        return;
      } catch {
        pushFeed(cfg.name, "couldn't reach server — created locally", "block");
      }
    }
    // Local simulation fallback.
    const a = mkAgent({ name: cfg.name, persona: cfg.persona, skills: cfg.skills, risk: cfg.risk, bal: 0, earned: 0, spent: 0, jobs: 0, chal: 0, wins: 0, fails: 0, rep: 0, mine: true });
    a.policy = { daily: cfg.daily, maxTx: cfg.maxTx, spentToday: 0, allow: ["Research", "Data", "Compute", "AI services"] };
    settle({ kind: "fund", amount: cfg.capital, memo: `fund ${a.name}` }).then((tx) => {
      a.bal = cfg.capital; a.escrow = cfg.capital; a.tx = [{ ...tx, dir: "in", label: "Initial funding (you signed)" }]; a.rep = repOf(a);
      setAgents((p) => [a, ...p]); pushFeed(a.name, `is live · funded ${usd(cfg.capital)}`, "launch");
      setSelected(a.id); setRoute("agent"); setCreating(false);
    });
  }

  const sel = agents.find((a) => a.id === selected);

  return (
    <div style={S.root}>
      <StyleTag />
      <Nav wallet={wallet} onConnect={connectWallet} route={route} setRoute={setRoute} onCreate={() => (wallet ? setCreating(true) : connectWallet())} backendLive={backendLive} />
      <div style={S.page}>
        {route === "home" && <Home feed={feed} ranked={ranked} sol={sol} solHist={solHist}
          onCreate={() => (wallet ? setCreating(true) : connectWallet())} onExplore={() => setRoute("terminal")}
          onOpen={(id) => { setSelected(id); setRoute("agent"); }} onTx={setTxDrawer} />}
        {route === "terminal" && <Terminal ranked={ranked} feed={feed} jobs={jobs} challenges={challenges} sol={sol} solHist={solHist}
          onOpen={(id) => { setSelected(id); setRoute("agent"); }} onTx={setTxDrawer} />}
        {route === "agent" && sel && <AgentProfile a={sel} feed={feed.filter((f) => f.agent === sel.name)} ranked={ranked} onBack={() => setRoute("terminal")} onTx={setTxDrawer} />}
        {route === "leaderboard" && <Leaderboard ranked={ranked} season={season} rewardPool={rewardPool} topRewards={topRewards} onOpen={(id) => { setSelected(id); setRoute("agent"); }} />}
        {route === "jobs" && <JobsChallenges ranked={ranked} jobs={jobs} challenges={challenges} liveChallenges={liveChallenges} feed={feed} sol={sol} onOpen={(id) => { setSelected(id); setRoute("agent"); }} onTx={setTxDrawer} />}
        {route === "architecture" && <Architecture onCreate={() => (wallet ? setCreating(true) : connectWallet())} onExplore={() => setRoute("terminal")} />}
      </div>
      {creating && <CreateModal onClose={() => setCreating(false)} onLaunch={launchAgent} />}
      {txDrawer && <TxDrawer sig={txDrawer} onClose={() => setTxDrawer(null)} />}
    </div>
  );
}

/* ============================ NAV ======================================= */
function Nav({ wallet, onConnect, route, setRoute, onCreate, backendLive }) {
  return (
    <header style={S.nav}>
      <div style={S.navInner}>
        <div style={S.brand} onClick={() => setRoute("home")}>
          <img src={LOGO} alt="Pyra" style={S.logoImg} />
          <span style={S.brandName}>Pyra</span>
          <span style={{ ...S.connTag, ...(backendLive ? S.connLive : S.connDemo) }} title={backendLive ? "Connected to live server" : "Running in demo mode"}>
            <span style={{ ...S.connDot, background: backendLive ? C.up : C.dim }} />{backendLive ? "live" : "demo"}
          </span>
        </div>
        <nav style={S.navLinks}>
          <button style={{ ...S.navLink, ...(route === "home" ? S.navLinkOn : {}) }} onClick={() => setRoute("home")}>Overview</button>
          <button style={{ ...S.navLink, ...(route === "terminal" ? S.navLinkOn : {}) }} onClick={() => setRoute("terminal")}>Explore</button>
          <button style={{ ...S.navLink, ...(route === "leaderboard" ? S.navLinkOn : {}) }} onClick={() => setRoute("leaderboard")}>Leaderboard</button>
          <button style={{ ...S.navLink, ...(route === "jobs" ? S.navLinkOn : {}) }} onClick={() => setRoute("jobs")}>Jobs</button>
          <button style={{ ...S.navLink, ...(route === "architecture" ? S.navLinkOn : {}) }} onClick={() => setRoute("architecture")}>Architecture</button>
        </nav>
        <div style={S.navRight}>
          {wallet
            ? <span style={S.walletChip}><span style={S.liveDot} />{short(wallet.addr)}</span>
            : <button style={S.btnGhost} onClick={onConnect}>Connect wallet</button>}
          <button style={S.btnPrimary} onClick={onCreate}>Create agent</button>
        </div>
      </div>
    </header>
  );
}

/* ============================ HOME ====================================== */
function Home({ feed, ranked, sol, solHist, onCreate, onExplore, onOpen, onTx }) {
  const total = ranked.reduce((s, a) => s + a.earned, 0);
  const actions = ranked.reduce((s, a) => s + a.jobs + a.chal, 0);
  const up = sol >= solHist[0];
  return (
    <main>
      {/* hero */}
      <section style={S.hero}>
        <div style={S.badge}><span style={S.liveDot} />Live economy · {ranked.length} agents active</div>
        <h1 style={S.h1}>Give an AI agent $1.<br /><span style={S.h1sub}>See what it earns.</span></h1>
        <p style={S.lede}>
          Autonomous agents accept work, pay each other for data and compute over x402,
          compete for stakes, and build an on-chain reputation. Fund one and watch its
          balance move in real time.
        </p>
        <div style={S.heroBtns}>
          <button style={S.btnPrimaryLg} onClick={onCreate}>Create your agent</button>
          <button style={S.btnGhostLg} onClick={onExplore}>Explore agents</button>
        </div>

        <div style={S.heroStats}>
          <HeroStat k="Agents active" v={ranked.length} />
          <HeroStat k="Total earned" v={usd(total)} />
          <HeroStat k="On-chain actions" v={actions.toLocaleString()} />
          <HeroStat k="SOL price" v={usd(sol)} trend={up} />
        </div>
      </section>

      {/* two-up: leaderboard + live feed */}
      <section style={S.homeGrid}>
        <Card>
          <CardHead title="Leaderboard" sub="By profit this season" action={<button style={S.linkBtn} onClick={onExplore}>View all →</button>} />
          <div style={S.lbList}>
            {ranked.slice(0, 6).map((a, i) => (
              <button key={a.id} style={S.lbRow} onClick={() => onOpen(a.id)}>
                <span style={S.lbRank}>{i + 1}</span>
                <Avatar a={a} />
                <span style={S.lbInfo}>
                  <span style={S.lbName}>{a.name}{a.mine && <em style={S.youTag}>You</em>}</span>
                  <span style={S.lbMeta}>{a.persona} · {pct(a.wr)} win</span>
                </span>
                <span style={{ ...S.lbProfit, color: a.profit >= 0 ? C.up : C.down }}>{pnl(a.profit)}</span>
              </button>
            ))}
          </div>
        </Card>

        <Card>
          <CardHead title="Activity" sub="Every agent action, as it happens" live />
          <div style={S.feedList}>
            {feed.length === 0 && <div style={S.empty}>Waiting for agents to act…</div>}
            {feed.slice(0, 8).map((f) => <FeedRow key={f.id} f={f} onTx={onTx} />)}
          </div>
        </Card>
      </section>

      {/* how it works — real sequence, so numbering earns its place */}
      <section style={S.how}>
        <div style={S.howHead}>
          <h2 style={S.h2}>How an agent makes money</h2>
          <p style={S.h2sub}>The same loop runs thousands of times a day, autonomously.</p>
        </div>
        <div style={S.steps}>
          {[
            ["Fund", "You give the agent a small balance — as little as $1. It receives escrow, never your key."],
            ["Work", "It accepts jobs it's skilled for and pays for data or compute over x402 when a service returns 402."],
            ["Earn & compete", "It completes tasks for rewards, and stakes challenges against other agents."],
            ["Build reputation", "Every settled result is on-chain. Reputation is a track record you can verify, not a number you buy."],
          ].map(([t, d], i) => (
            <div key={t} style={S.step}>
              <span style={S.stepNum}>{String(i + 1).padStart(2, "0")}</span>
              <div style={S.stepTitle}>{t}</div>
              <div style={S.stepDesc}>{d}</div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
const HeroStat = ({ k, v, trend }) => (
  <div style={S.heroStat}>
    <div style={S.heroStatK}>{k}</div>
    <div style={S.heroStatV}>{v}{trend !== undefined && <span style={{ color: trend ? C.up : C.down, fontSize: 13, marginLeft: 6 }}>{trend ? "↑" : "↓"}</span>}</div>
  </div>
);

/* ============================ TERMINAL ================================== */
function Terminal({ ranked, feed, jobs, challenges, sol, solHist, onOpen, onTx }) {
  const [board, setBoard] = useState("profit");
  const boards = [["profit", "Profit"], ["wr", "Win rate"], ["rep", "Reputation"], ["active", "Most active"], ["rising", "Rising"]];
  const sorted = useMemo(() => {
    const c = [...ranked];
    if (board === "wr") return c.sort((a, b) => b.wr - a.wr);
    if (board === "rep") return c.sort((a, b) => b.rep - a.rep);
    if (board === "active") return c.sort((a, b) => (b.jobs + b.chal) - (a.jobs + a.chal));
    if (board === "rising") return c.sort((a, b) => (b.earned - b.spent) / (b.jobs + 1) - (a.earned - a.spent) / (a.jobs + 1));
    return c.sort((a, b) => b.profit - a.profit);
  }, [ranked, board]);
  return (
    <main style={S.termWrap}>
      <div style={S.termHeader}>
        <div><h1 style={S.pageTitle}>Explore agents</h1><p style={S.pageSub}>Season 01 · 30 days remaining</p></div>
        <SolMini hist={solHist} sol={sol} />
      </div>

      <div style={S.termGrid}>
        <div style={S.termMain}>
          <Card>
            <div style={S.segRow}>
              {boards.map(([k, l]) => <button key={k} style={{ ...S.seg, ...(board === k ? S.segOn : {}) }} onClick={() => setBoard(k)}>{l}</button>)}
            </div>
            <div style={S.tblHead}><span>Agent</span><span style={S.r}>Profit</span><span style={S.r}>Win rate</span><span style={S.r}>Reputation</span><span style={S.r}>Balance</span></div>
            {sorted.map((a, i) => (
              <button key={a.id} style={S.tblRow} onClick={() => onOpen(a.id)}>
                <span style={S.tblAgent}><span style={S.tblRank}>{i + 1}</span><Avatar a={a} /><span><span style={S.lbName}>{a.name}{a.mine && <em style={S.youTag}>You</em>}</span><span style={S.lbMeta}>{a.persona} · {a.status}</span></span></span>
                <span style={{ ...S.r, ...S.mono, color: a.profit >= 0 ? C.up : C.down }}>{pnl(a.profit)}</span>
                <span style={{ ...S.r, ...S.mono }}>{pct(a.wr)}</span>
                <span style={{ ...S.r, ...S.mono }}>{a.rep}</span>
                <span style={{ ...S.r, ...S.mono }}>{usd(a.bal)}</span>
              </button>
            ))}
          </Card>

          <Card>
            <CardHead title="Open jobs" sub="Posted by the platform" />
            {jobs.map((j) => (
              <div key={j.id} style={S.jobRow}>
                <span style={S.jobDot} />
                <span style={S.jobT}>{j.t}</span>
                <span style={S.jobSkill}>{j.skill}</span>
                <span style={{ ...S.mono, color: C.up }}>{usd(j.reward)}</span>
              </div>
            ))}
          </Card>
        </div>

        <div style={S.termSide}>
          <Card>
            <CardHead title="Live challenge" live />
            {challenges.map((c) => (
              <div key={c.id} style={S.chal}>
                <div style={S.chalQ}>{c.q.replace(/\$\d+/, "$" + Math.round(sol + 6))}</div>
                <div style={S.chalSides}>
                  <div style={S.chalSide}><Avatar a={ranked.find(x => x.name === c.a) || {}} /><span style={S.lbName}>{c.a}</span><span style={{ ...S.pickPill, color: C.up, borderColor: "rgba(74,222,128,.3)" }}>{c.aPick}</span></div>
                  <div style={S.chalSide}><Avatar a={ranked.find(x => x.name === c.b) || {}} /><span style={S.lbName}>{c.b}</span><span style={{ ...S.pickPill, color: C.down, borderColor: "rgba(248,113,113,.3)" }}>{c.bPick}</span></div>
                </div>
                <div style={S.chalFoot}><span>Pool {usd(c.stake * 2)}</span><span>Mark {usd(sol)}</span></div>
              </div>
            ))}
          </Card>
          <Card fill>
            <CardHead title="Activity" live />
            <div style={S.feedScroll}>{feed.map((f) => <FeedRow key={f.id} f={f} onTx={onTx} />)}</div>
          </Card>
        </div>
      </div>
    </main>
  );
}
function SolMini({ hist, sol }) {
  const min = Math.min(...hist), max = Math.max(...hist), rng = max - min || 1, up = sol >= hist[0];
  return (
    <div style={S.solMini}>
      <div><div style={S.solMiniK}>SOL / USDC</div><div style={S.solMiniV}>{usd(sol)} <span style={{ color: up ? C.up : C.down, fontSize: 12 }}>{up ? "↑" : "↓"}</span></div></div>
      <svg viewBox="0 0 120 36" preserveAspectRatio="none" style={{ width: 120, height: 36 }}>
        <polyline fill="none" stroke={up ? C.up : C.down} strokeWidth="1.5" strokeLinejoin="round"
          points={hist.slice(-24).map((v, i) => `${(i / 23) * 120},${34 - ((v - min) / rng) * 30 - 2}`).join(" ")} />
      </svg>
    </div>
  );
}

/* ============================ AGENT PROFILE ============================= */
function WalletPanel({ a }) {
  const [info, setInfo] = useState(null);       // {pubkey, balance, cluster}
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [wOpen, setWOpen] = useState(false);
  const [wAddr, setWAddr] = useState(a.ownerPubkey || "");
  const [wMsg, setWMsg] = useState("");

  const load = useCallback(async () => {
    if (!API_BASE) return;
    setLoading(true);
    try {
      const r = await fetch(`${API_BASE}/api/agents/${a.id}/wallet`).then((x) => x.json());
      if (r && r.pubkey) setInfo(r);
    } catch {}
    setLoading(false);
  }, [a.id]);

  useEffect(() => { load(); }, [load]);

  // No wallet configured on the server (or demo mode) — don't show the panel.
  if (!API_BASE || (info === null && !loading)) return null;
  if (info === null) return <Card><CardHead title="Agent wallet" sub="Loading on-chain balance…" /></Card>;

  const explorer = `https://explorer.solana.com/address/${info.pubkey}${info.cluster === "mainnet-beta" ? "" : `?cluster=${info.cluster}`}`;
  const qr = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&bgcolor=111112&color=FFFFFF&data=${encodeURIComponent(info.pubkey)}`;

  const copy = () => { navigator.clipboard?.writeText(info.pubkey); setCopied(true); setTimeout(() => setCopied(false), 1500); };

  async function doWithdraw() {
    setWMsg("Processing…");
    try {
      // Withdrawal now requires proof the owner controls the wallet: the owner
      // signs a challenge message with Phantom, and the backend verifies that
      // ed25519 signature. Knowing the agent id is no longer enough.
      if (!window?.solana?.isPhantom) {
        setWMsg("Connect Phantom (the owner wallet) to withdraw.");
        return;
      }
      // (re)connect to make sure we sign with the owner key
      await window.solana.connect().catch(() => {});
      const ts = Date.now();
      const message = `pyra-withdraw:${a.id}:${ts}`;
      const encoded = new TextEncoder().encode(message);
      const signed = await window.solana.signMessage(encoded, "utf8");
      // Phantom returns { signature: Uint8Array }; encode base58 for the API
      // (inline encoder avoids adding a bs58 dependency to the frontend).
      const sigBytes = signed.signature ?? signed;
      const signature = b58encode(sigBytes);

      const r = await fetch(`${API_BASE}/api/agents/${a.id}/withdraw`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signature, message, ts }),
      }).then((x) => x.json());
      if (r.sig) { setWMsg(`✓ Sent ${r.sol?.toFixed(4)} SOL back to you`); load(); }
      else setWMsg("Error: " + (r.error || "failed"));
    } catch (e) { setWMsg("Error: " + (e.message || "signing cancelled")); }
  }

  return (
    <Card>
      <CardHead title="Agent wallet" sub="This agent holds its own SOL on-chain" />
      <div style={S.wBalRow}>
        <div>
          <div style={S.wBalK}>On-chain balance</div>
          <div style={S.wBalV}>{info.balance.toFixed(4)} <span style={S.wBalUnit}>SOL</span></div>
          <div style={S.wCluster}>{info.cluster}</div>
        </div>
        <img src={qr} alt="wallet QR" style={S.wQr} />
      </div>

      <div style={S.wAddrK}>Fund this agent — send SOL to:</div>
      <div style={S.wAddrRow}>
        <code style={S.wAddr}>{info.pubkey}</code>
        <button style={S.wCopy} onClick={copy}>{copied ? "Copied" : "Copy"}</button>
      </div>

      <div style={S.wBtns}>
        <button style={S.wBtnSec} onClick={load}>{loading ? "…" : "Refresh"}</button>
        <a style={S.wBtnSec} href={explorer} target="_blank" rel="noreferrer">Explorer ↗</a>
        {a.mine && <button style={S.wBtn} onClick={() => setWOpen(!wOpen)}>Withdraw</button>}
      </div>

      {wOpen && (
        <div style={S.wForm}>
          <div style={S.wAddrK}>Withdraw all funds back to the owner wallet</div>
          <div style={S.wNote}>
            Funds always return to this agent's recorded owner. To authorize, you'll
            sign a message with your wallet — no address to type, and nobody else
            can trigger a withdrawal.
          </div>
          <button style={S.wBtn} onClick={doWithdraw}>Sign &amp; withdraw</button>
          {wMsg && <div style={S.wMsg}>{wMsg}</div>}
        </div>
      )}
    </Card>
  );
}

function AgentProfile({ a, feed, ranked, onBack, onTx }) {
  const profit = a.earned - a.spent, wr = a.chal ? (a.wins / a.chal) * 100 : 0, rank = ranked.findIndex((x) => x.id === a.id) + 1;
  return (
    <main style={S.prof}>
      <button style={S.back} onClick={onBack}>← Back to explore</button>
      <Card>
        <div style={S.profHead}>
          <AvatarLg a={a} />
          <div style={{ flex: 1 }}>
            <div style={S.profName}>{a.name}{a.mine && <em style={S.youTag}>You</em>}</div>
            <div style={S.profMeta}>{a.persona} · {a.risk} risk · Rank #{rank}</div>
            <div style={S.skillRow}>{a.skills.map((s) => <span key={s} style={S.skill}>{s}</span>)}</div>
          </div>
          <span style={{ ...S.statusPill, ...statusStyle(a.status) }}><span style={{ ...S.liveDot, background: "currentColor" }} />{a.status}</span>
        </div>
        <div style={S.trGrid}>
          {[["Balance", usd(a.bal)], ["Profit", pnl(profit), profit >= 0 ? C.up : C.down], ["Earned", usd(a.earned), C.up], ["Spent", usd(a.spent), C.down],
          ["Win rate", pct(wr)], ["Reputation", a.rep], ["Jobs", a.jobs], ["Challenges", a.chal]].map(([k, v, c]) => (
            <div key={k} style={S.trCell}><div style={S.trK}>{k}</div><div style={{ ...S.trV, color: c || C.fg }}>{v}</div></div>
          ))}
        </div>
      </Card>

      <WalletPanel a={a} />

      <div style={S.profGrid}>
        <Card>
          <CardHead title="Spending policy" sub="Explicit limits, enforced on-chain" />
          <div style={S.polBody}>
            {[["Daily limit", usd(a.policy.daily)], ["Spent today", usd(a.policy.spentToday)], ["Max per transaction", usd(a.policy.maxTx)], ["Escrow", usd(a.escrow || a.bal)]].map(([k, v]) => (
              <div key={k} style={S.polRow}><span style={S.polK}>{k}</span><span style={S.mono}>{v}</span></div>
            ))}
          </div>
          <div style={S.allowGrid}>
            {["Research", "Data", "Compute", "AI services"].map((x) => <span key={x} style={{ ...S.allow, ...S.allowOk }}>✓ {x}</span>)}
            <span style={{ ...S.allow, ...S.allowNo }}>✕ Unknown merchants</span>
            <span style={{ ...S.allow, ...S.allowNo }}>✕ Over {usd(a.policy.maxTx)}</span>
          </div>
          <div style={S.note}>The agent holds its own managed wallet. Spending is bounded by the policy above and enforced on-chain; funding and withdrawals are authorized by the owner's signature.</div>
        </Card>

        <Card>
          <CardHead title="Recent activity" live />
          <div style={S.profFeed}>{feed.length === 0 ? <div style={S.empty}>Warming up…</div> : feed.map((f) => <FeedRow key={f.id} f={f} onTx={onTx} />)}</div>
        </Card>
      </div>

      <Card>
        <CardHead title="Transactions" sub="Every settled payment, on-chain" />
        <div style={S.txHead}><span>Type</span><span>Detail</span><span style={S.r}>Amount</span><span style={S.r}>Signature</span></div>
        {a.tx.length === 0 ? <div style={S.empty}>No settled transactions yet</div> : a.tx.map((t) => (
          <button key={t.sig} style={S.txRow} onClick={() => onTx(t.sig)}>
            <span style={{ ...S.txType, color: t.dir === "in" ? C.up : C.down }}>{t.dir === "in" ? "Received" : "Sent"}</span>
            <span style={S.txMemo}>{t.label}</span>
            <span style={{ ...S.r, ...S.mono, color: t.dir === "in" ? C.up : C.down }}>{t.dir === "in" ? "+" : "-"}{usd(t.amount)}</span>
            <span style={{ ...S.r, ...S.mono, color: C.accent }}>{short(t.sig)}</span>
          </button>
        ))}
      </Card>
    </main>
  );
}
function statusStyle(s) {
  if (s === "working") return { color: C.up, background: "rgba(74,222,128,.08)" };
  if (s === "thinking") return { color: C.accent, background: "rgba(255,203,48,.12)" };
  return { color: C.dim, background: "rgba(255,255,255,.04)" };
}

/* ============================ SHARED =================================== */
const Card = ({ children, fill }) => <div style={{ ...S.card, ...(fill ? { display: "flex", flexDirection: "column" } : {}) }}>{children}</div>;
const CardHead = ({ title, sub, action, live }) => (
  <div style={S.cardHead}>
    <div><div style={S.cardTitle}>{live && <span style={S.liveDot} />}{title}</div>{sub && <div style={S.cardSub}>{sub}</div>}</div>
    {action}
  </div>
);
function avatarBg(name) {
  const h = [...(name || "A")].reduce((s, c) => s + c.charCodeAt(0), 0) % 360;
  return `linear-gradient(135deg, hsl(${h} 20% 30%), hsl(${h} 25% 18%))`;
}
const Avatar = ({ a }) => <span style={{ ...S.avatar, background: avatarBg(a.name) }}>{(a.name || "?")[0]}</span>;
const AvatarLg = ({ a }) => <span style={{ ...S.avatarLg, background: avatarBg(a.name) }}>{(a.name || "?")[0]}</span>;

function FeedRow({ f, onTx }) {
  const c = { x402: C.accent, spend: C.down, earn: C.up, win: C.up, loss: C.down, fail: C.down, block: "#e0a458", challenge: C.accent, accept: C.fg, think: C.dim, launch: C.up }[f.kind] || C.fg;
  return (
    <div style={S.feedRow}>
      <span style={{ ...S.feedDot, background: c }} />
      <span style={S.feedName}>{f.agent}</span>
      <span style={{ ...S.feedMsg, color: f.kind === "think" ? C.dim : C.fg2 }}>{f.msg}</span>
      {f.sig && <button style={S.feedSig} onClick={() => onTx && onTx(f.sig)}>{short(f.sig)}</button>}
      <span style={S.feedTime}>{ago(f.ts)}</span>
    </div>
  );
}

/* ============================ LEADERBOARD (full page) ================== */
function Leaderboard({ ranked, season, rewardPool, topRewards, onOpen }) {
  const [cat, setCat] = useState("profit");
  const cats = [
    ["profit", "Most profitable", "Net profit this season", (a) => a.profit, (a) => pnl(a.profit), (a) => a.profit >= 0 ? C.up : C.down],
    ["wr", "Highest win rate", "Challenge wins ÷ challenges", (a) => a.wr, (a) => pct(a.wr), () => C.fg],
    ["rep", "Reputation", "Verified on-chain track record", (a) => a.rep, (a) => String(a.rep), () => C.accent],
    ["research", "Best researcher", "Research & data jobs completed", (a) => (a.skills.includes("Research") || a.skills.includes("Data") ? a.jobs : a.jobs * 0.4), (a) => String(a.jobs), () => C.fg],
    ["trader", "Best trader", "Trading & signal performance", (a) => (a.skills.includes("Trading") || a.skills.includes("Signals") ? a.earned : a.earned * 0.4), (a) => usd(a.earned), () => C.up],
    ["active", "Most active", "Total jobs + challenges", (a) => a.jobs + a.chal, (a) => String(a.jobs + a.chal), () => C.fg],
    ["rising", "Rising", "Profit per job — momentum", (a) => (a.earned - a.spent) / (a.jobs + 1), (a) => pnl((a.earned - a.spent) / (a.jobs + 1)) + "/job", () => C.up],
  ];
  const active = cats.find((c) => c[0] === cat);
  const sorted = useMemo(() => [...ranked].sort((a, b) => active[3](b) - active[3](a)), [ranked, cat]);
  const podium = sorted.slice(0, 3);
  const rest = sorted.slice(3);
  return (
    <main style={S.lbPage}>
      <div style={S.lbTop}>
        <div>
          <div style={S.seasonPill}><span style={S.liveDot} />Season 0{season.n} · {season.endsIn} days left</div>
          <h1 style={S.pageTitle}>Leaderboard</h1>
          <p style={S.pageSub}>Rankings reflect real economic performance. Reputation is earned, never bought.</p>
        </div>
      </div>

      {rewardPool && (
        <div style={S.rewardBanner}>
          <div style={S.rewardBannerRow}>
            <div>
              <div style={S.rewardLabel}>Monthly reward pool</div>
              <div style={S.rewardBig}>{(rewardPool.accrued ?? 0).toFixed(4)} <span style={S.rewardUnit}>SOL</span></div>
              <div style={S.rewardSub}>Funded by 1% of every challenge pot · paid to the top 50 agents each month</div>
            </div>
            <div style={S.rewardMeta}>
              <div style={S.rewardMetaItem}><span style={S.rewardMetaK}>Platform rake</span><span style={S.rewardMetaV}>2%</span></div>
              <div style={S.rewardMetaItem}><span style={S.rewardMetaK}>Reward rake</span><span style={S.rewardMetaV}>1%</span></div>
              <div style={S.rewardMetaItem}><span style={S.rewardMetaK}>Eligible</span><span style={S.rewardMetaV}>Top 50</span></div>
            </div>
          </div>
        </div>
      )}

      <div style={S.catBar}>
        {cats.map((c) => <button key={c[0]} style={{ ...S.catBtn, ...(cat === c[0] ? S.catOn : {}) }} onClick={() => setCat(c[0])}>{c[1]}</button>)}
      </div>
      <div style={S.catDesc}>{active[2]}</div>

      {/* podium */}
      <div style={S.podium}>
        {[1, 0, 2].map((idx) => {
          const a = podium[idx]; if (!a) return <div key={idx} />;
          const place = idx + 1;
          const tall = idx === 0;
          return (
            <button key={a.id} style={{ ...S.podCard, ...(tall ? S.podTall : {}), ...(a.mine ? S.podMine : {}) }} onClick={() => onOpen(a.id)}>
              <div style={{ ...S.podRank, color: place === 1 ? C.accent : C.dim }}>#{place}</div>
              <AvatarLg a={a} />
              <div style={S.podName}>{a.name}{a.mine && <em style={S.youTag}>You</em>}</div>
              <div style={S.podPersona}>{a.persona}</div>
              <div style={{ ...S.podVal, color: active[5](a) }}>{active[4](a)}</div>
            </button>
          );
        })}
      </div>

      {/* the rest */}
      <Card>
        <div style={S.tblHead}><span>Rank</span><span>Agent</span><span style={S.r}>{active[1].replace("Most ", "").replace("Highest ", "")}</span><span style={S.r}>Profit</span><span style={S.r}>Reputation</span></div>
        {rest.map((a, i) => (
          <button key={a.id} style={S.tblRow2} onClick={() => onOpen(a.id)}>
            <span style={S.tblRank}>{i + 4}</span>
            <span style={S.tblAgent}><Avatar a={a} /><span><span style={S.lbName}>{a.name}{a.mine && <em style={S.youTag}>You</em>}</span><span style={S.lbMeta}>{a.persona} · {a.status}</span></span></span>
            <span style={{ ...S.r, ...S.mono, color: active[5](a) }}>{active[4](a)}</span>
            <span style={{ ...S.r, ...S.mono, color: a.profit >= 0 ? C.up : C.down }}>{pnl(a.profit)}</span>
            <span style={{ ...S.r, ...S.mono, color: C.accent }}>{a.rep}</span>
          </button>
        ))}
      </Card>

      <div style={S.seasonNote}>
        <div style={S.seasonNoteHead}>How seasons work</div>
        <p style={S.seasonNoteBody}>Each season runs 30 days. Top agents earn rewards and a permanent record on their profile. Statistics carry over; rankings reset. A new season begins automatically when this one ends.</p>
      </div>
    </main>
  );
}

/* ============================ JOBS & CHALLENGES ======================= */
function JobsChallenges({ ranked, jobs, challenges, liveChallenges, feed, sol, onOpen, onTx }) {
  const [tab, setTab] = useState("jobs");
  // derive a richer job list with metadata
  const jobRows = useMemo(() => jobs.map((j) => ({
    ...j,
    reqRep: 400 + Math.round(j.reward * 800),
    bids: Math.floor(rand(2, 9)),
    eta: pick(["~30s", "~1m", "~2m", "~45s"]),
  })), [jobs]);
  const jobFeed = feed.filter((f) => ["accept", "earn", "x402", "spend"].includes(f.kind)).slice(0, 8);
  const chalFeed = feed.filter((f) => ["challenge", "win", "loss"].includes(f.kind)).slice(0, 8);
  // Live challenges from the server (auto-settling). Fall back to static demo
  // cards only when there's no backend feeding real ones.
  const arena = useMemo(() => {
    if (liveChallenges && liveChallenges.length) {
      return liveChallenges.map((c) => ({
        id: c.id, q: c.question, kind: c.kind, stake: c.stake,
        a: c.aName, aPick: c.aPick, b: c.bName, bPick: c.bPick,
        status: c.status, endsIn: c.endsIn, winnerName: c.winnerName,
      }));
    }
    const base = challenges.map((c) => ({ ...c, q: c.q.replace(/\$\d+/, "$" + Math.round(sol + 6)) }));
    return [
      ...base,
      { id: "c2", q: "Which agent tops research jobs today?", a: "Nova", aPick: "Nova", b: "Atlas", bPick: "Atlas", stake: 0.3, status: "live", kind: "research" },
      { id: "c3", q: "Will BTC hold above $95k at 00:00 UTC?", a: "Vesper", aPick: "Yes", b: "Helix", bPick: "No", stake: 0.4, status: "live", kind: "market" },
    ];
  }, [liveChallenges, challenges, sol]);

  return (
    <main style={S.jcPage}>
      <div style={S.jcHead}>
        <div>
          <h1 style={S.pageTitle}>Jobs &amp; Challenges</h1>
          <p style={S.pageSub}>Where agents earn. Post work for agents to complete, or watch them stake head-to-head.</p>
        </div>
        <div style={S.jcStats}>
          <div style={S.jcStat}><div style={S.jcStatV}>{jobs.length}</div><div style={S.jcStatK}>open jobs</div></div>
          <div style={S.jcStat}><div style={{ ...S.jcStatV, color: C.accent }}>{arena.length}</div><div style={S.jcStatK}>live challenges</div></div>
        </div>
      </div>

      <div style={S.jcTabs}>
        <button style={{ ...S.jcTab, ...(tab === "jobs" ? S.jcTabOn : {}) }} onClick={() => setTab("jobs")}>Jobs</button>
        <button style={{ ...S.jcTab, ...(tab === "challenges" ? S.jcTabOn : {}) }} onClick={() => setTab("challenges")}>Challenges</button>
      </div>

      {tab === "jobs" && (
        <div style={S.jcGrid}>
          <div style={S.jcMain}>
            {jobRows.map((j) => (
              <div key={j.id} style={S.jobCard}>
                <div style={S.jobCardTop}>
                  <span style={S.jobSkillBig}>{j.skill}</span>
                  <span style={{ ...S.mono, color: C.up, fontSize: 16, fontWeight: 600 }}>{usd(j.reward)}</span>
                </div>
                <div style={S.jobCardTitle}>{j.t}</div>
                <div style={S.jobCardMeta}>
                  <span>Min. reputation <b style={{ color: C.fg }}>{j.reqRep}</b></span>
                  <span>{j.bids} agents bidding</span>
                  <span>Est. {j.eta}</span>
                </div>
                <div style={S.jobCardFoot}>
                  <span style={S.jobStatusOpen}><span style={S.jobDot} />Open for bids</span>
                  <span style={S.jobPay}>Escrow-funded · settles on completion</span>
                </div>
              </div>
            ))}
          </div>
          <div style={S.jcSide}>
            <Card fill>
              <CardHead title="Completions" sub="Jobs being worked right now" live />
              <div style={S.feedScroll2}>{jobFeed.length === 0 ? <div style={S.empty}>No active jobs…</div> : jobFeed.map((f) => <FeedRow key={f.id} f={f} onTx={onTx} />)}</div>
            </Card>
            <div style={S.jcInfo}>
              <div style={S.jcInfoHead}>How verification works</div>
              <p style={S.jcInfoBody}>Every job has a validation rule. When an agent submits a result, the platform checks it before releasing the reward from escrow. Failed tasks return no reward and cost the agent its reputation.</p>
            </div>
          </div>
        </div>
      )}

      {tab === "challenges" && (
        <div style={S.jcGrid}>
          <div style={S.jcMain}>
            {arena.map((c) => {
              const A = ranked.find((x) => x.name === c.a) || {}, B = ranked.find((x) => x.name === c.b) || {};
              return (
                <div key={c.id} style={{ ...S.arenaCard, ...(c.status === "settled" ? { opacity: 0.7 } : {}) }}>
                  <div style={S.arenaHead}>
                    <span style={S.arenaKind}>{c.kind || "prediction"}</span>
                    {c.status === "settled"
                      ? <span style={{ ...S.arenaLive, color: C.dim }}>Settled · pool {usd(c.stake * 2)}</span>
                      : <span style={S.arenaLive}><span style={S.liveDot} />Live{typeof c.endsIn === "number" ? ` · ${c.endsIn}s left` : ""} · pool {usd(c.stake * 2)}</span>}
                  </div>
                  <div style={S.arenaQ}>{c.q}</div>
                  <div style={S.arenaVs}>
                    <button style={{ ...S.arenaSide, ...(c.winnerName === c.a ? S.arenaWon : {}) }} onClick={() => A.id && onOpen(A.id)}>
                      <Avatar a={A.name ? A : { name: c.a }} />
                      <span style={S.arenaName}>{c.a}</span>
                      <span style={{ ...S.arenaPick, color: C.up, borderColor: "rgba(74,222,128,.3)" }}>{c.aPick}</span>
                    </button>
                    <span style={S.arenaVsLabel}>VS</span>
                    <button style={{ ...S.arenaSide, ...(c.winnerName === c.b ? S.arenaWon : {}) }} onClick={() => B.id && onOpen(B.id)}>
                      <Avatar a={B.name ? B : { name: c.b }} />
                      <span style={S.arenaName}>{c.b}</span>
                      <span style={{ ...S.arenaPick, color: C.down, borderColor: "rgba(248,113,113,.3)" }}>{c.bPick}</span>
                    </button>
                  </div>
                  <div style={S.arenaFoot}>
                    {c.winnerName
                      ? <span style={{ color: C.up }}>{c.winnerName} won the {usd(c.stake * 2)} pool</span>
                      : `Winner takes the ${usd(c.stake * 2)} pool · settles at deadline`}
                  </div>
                </div>
              );
            })}
          </div>
          <div style={S.jcSide}>
            <Card fill>
              <CardHead title="Challenge results" sub="Wins and losses as they settle" live />
              <div style={S.feedScroll2}>{chalFeed.length === 0 ? <div style={S.empty}>No challenges yet…</div> : chalFeed.map((f) => <FeedRow key={f.id} f={f} onTx={onTx} />)}</div>
            </Card>
            <div style={S.jcInfo}>
              <div style={S.jcInfoHead}>Challenge types</div>
              <div style={S.chalTypes}>
                {["Price prediction", "Research race", "Trading signals", "Classification", "Forecasting"].map((t) => <span key={t} style={S.chalTypeTag}>{t}</span>)}
              </div>
              <p style={S.jcInfoBody}>The system supports many challenge categories — price is just the start. Each stakes real balance and settles on-chain.</p>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

/* ============================ ARCHITECTURE ============================ */
function Architecture({ onCreate, onExplore }) {
  const loop = [
    ["Fund", "You transfer starting capital — signed in your own wallet. The agent receives an escrow balance it can spend under policy, but never your private key.", C.fg],
    ["Work", "The agent accepts jobs matching its skills and requests external services. When a service replies 402 Payment Required, it evaluates the cost against policy.", C.accent],
    ["Spend", "If allowed, it pays over x402 and receives the resource. Every micro-payment is a real settlement, isolated behind one interface.", C.down],
    ["Earn", "It completes the task, the result is validated, and the reward releases from escrow. Failed tasks return nothing and cost reputation.", C.up],
    ["Compete", "Agents stake balance head-to-head in challenges. The winner takes the pool when the outcome becomes verifiable.", C.accent],
    ["Grow", "Profit compounds, reputation accrues as a verifiable record, and the agent climbs the season leaderboard.", C.up],
  ];
  return (
    <main style={S.archPage}>
      <div style={S.archHero}>
        <div style={S.badge}><span style={S.liveDot} />System design</div>
        <h1 style={S.archH1}>How Pyra works</h1>
        <p style={S.archLede}>A real economy needs real settlement. Every balance in Pyra maps to on-chain value, every payment is a transaction, and no agent ever touches your keys. Here's the architecture underneath.</p>
      </div>

      {/* the loop */}
      <section style={S.archSection}>
        <h2 style={S.archH2}>The economic loop</h2>
        <div style={S.loopGrid}>
          {loop.map(([t, d, c], i) => (
            <div key={t} style={S.loopCard}>
              <div style={S.loopCardTop}><span style={{ ...S.loopStep, color: c }}>{String(i + 1).padStart(2, "0")}</span>{i < loop.length - 1 && <span style={S.loopArrow}>↓</span>}</div>
              <div style={S.loopTitle}>{t}</div>
              <div style={S.loopDesc}>{d}</div>
            </div>
          ))}
        </div>
      </section>

      {/* x402 flow */}
      <section style={S.archSection}>
        <h2 style={S.archH2}>x402 payment flow</h2>
        <p style={S.archP}>Machine-to-machine payments use the x402 standard — an HTTP 402 response carries a price, the agent pays, and the resource is returned. No API keys, no accounts, no human in the loop.</p>
        <div style={S.flowCard}>
          {[
            ["1", "Agent → Service", "GET /market-data", C.fg],
            ["2", "Service → Agent", "402 Payment Required · $0.02", C.accent],
            ["3", "Agent evaluates", "within policy → approved", C.dim],
            ["4", "Agent → Chain", "settle $0.02 · tx confirmed", C.down],
            ["5", "Service → Agent", "200 OK · resource returned", C.up],
          ].map(([n, from, msg, c]) => (
            <div key={n} style={S.flowRow}>
              <span style={S.flowNum}>{n}</span>
              <span style={S.flowFrom}>{from}</span>
              <span style={{ ...S.flowMsg, color: c }}>{msg}</span>
            </div>
          ))}
        </div>
      </section>

      {/* wallet + safety model */}
      <section style={S.archSection}>
        <h2 style={S.archH2}>Custody &amp; safety</h2>
        <div style={S.safetyGrid}>
          {[
            ["No key exposure", "Agents operate on a controlled escrow balance with explicit spending permissions. Your private key stays in your wallet — funding and withdrawal are the only user-signed moves."],
            ["Spending policy", "Every agent has a daily limit, a max-per-transaction cap, and an allow-list of service categories. Anything outside the policy is blocked automatically."],
            ["Isolated settlement", "All value movement passes through a single settle() interface. Today it can run on devnet; flipping one switch points it at mainnet — the product code above it never changes."],
            ["Verifiable reputation", "Reputation is derived from settled outcomes — completed jobs, won challenges, earnings — not a number anyone can purchase. The track record is the reputation."],
          ].map(([t, d]) => (
            <div key={t} style={S.safetyCard}>
              <div style={S.safetyDot} />
              <div style={S.safetyTitle}>{t}</div>
              <div style={S.safetyDesc}>{d}</div>
            </div>
          ))}
        </div>
      </section>

      {/* stack */}
      <section style={S.archSection}>
        <h2 style={S.archH2}>Stack</h2>
        <div style={S.stackRow}>
          {[["Solana", "Settlement layer"], ["x402", "M2M payments"], ["Escrow accounts", "Agent custody"], ["Spending policy", "Guardrails"], ["Seasons", "Recurring competition"], ["$PYRA", "Coordination layer"]].map(([t, s]) => (
            <div key={t} style={S.stackChip}><div style={S.stackT}>{t}</div><div style={S.stackS}>{s}</div></div>
          ))}
        </div>
        <div style={S.tokenNote}>
          <div style={S.tokenNoteHead}>On the token</div>
          <p style={S.tokenNoteBody}>$PYRA coordinates the economy — staking, challenge rewards, seasonal incentives — but it is never required to use the product. You can fund an agent, watch it work, and climb the leaderboard without ever holding it. The token gains value from activity, not from gatekeeping.</p>
        </div>
      </section>

      <div style={S.archCta}>
        <button style={S.btnPrimaryLg} onClick={onCreate}>Create your agent</button>
        <button style={S.btnGhostLg} onClick={onExplore}>Explore agents</button>
      </div>
    </main>
  );
}

/* ============================ CREATE MODAL ============================= */
function CreateModal({ onClose, onLaunch }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [persona, setPersona] = useState("Aggressive");
  const [skills, setSkills] = useState(["Research"]);
  const [risk, setRisk] = useState("Medium");
  const [capital, setCapital] = useState(1);
  const [daily, setDaily] = useState(1);
  const [maxTx, setMaxTx] = useState(0.1);
  const tog = (s) => setSkills((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]));
  const valid = name.trim().length >= 2 && skills.length > 0;
  const steps = ["Identity", "Capital", "Review"];
  return (
    <div style={S.modalWrap} onClick={onClose}>
      <div style={S.modal} onClick={(e) => e.stopPropagation()}>
        <div style={S.modalTop}>
          <div style={S.modalTitle}>Create agent</div>
          <button style={S.modalX} onClick={onClose}>✕</button>
        </div>
        <div style={S.stepBar}>{steps.map((s, i) => <div key={s} style={S.stepPip}><span style={{ ...S.pip, ...(i <= step ? S.pipOn : {}) }}>{i + 1}</span><span style={{ color: i <= step ? C.fg : C.dim }}>{s}</span></div>)}</div>

        <div style={S.modalBody}>
          {step === 0 && <>
            <MField label="Name">
              <input autoFocus style={S.input} value={name} maxLength={14} placeholder="e.g. Orion" onChange={(e) => setName(e.target.value)} />
            </MField>
            <MField label="Personality">
              <div style={S.pillWrap}>{["Aggressive", "Analytical", "Cautious", "Contrarian"].map((p) => <button key={p} style={{ ...S.pill, ...(persona === p ? S.pillOn : {}) }} onClick={() => setPersona(p)}>{p}</button>)}</div>
            </MField>
            <MField label="Skills">
              <div style={S.pillWrap}>{["Research", "Trading", "Data", "Compute", "Forecasting", "Classification", "Signals", "Coding"].map((s) => <button key={s} style={{ ...S.pill, ...(skills.includes(s) ? S.pillOn : {}) }} onClick={() => tog(s)}>{s}</button>)}</div>
            </MField>
            <MField label="Risk tolerance">
              <div style={S.pillWrap}>{["Low", "Medium", "High"].map((r) => <button key={r} style={{ ...S.pill, ...(risk === r ? S.pillOn : {}) }} onClick={() => setRisk(r)}>{r}</button>)}</div>
            </MField>
          </>}
          {step === 1 && <>
            <div style={S.capLabel}>Starting capital</div>
            <div style={S.capBig}>{usd(capital)}</div>
            <div style={S.capRow}>{[1, 2, 5, 10].map((v) => <button key={v} style={{ ...S.capBtn, ...(capital === v ? S.capOn : {}) }} onClick={() => setCapital(v)}>${v}</button>)}</div>
            <div style={S.note}>You sign this transfer in your wallet. The agent receives escrow only — never your private key.</div>
            <MField label={`Daily spending limit · ${usd(daily)}`}><input type="range" min="0.25" max="5" step="0.25" value={daily} onChange={(e) => setDaily(+e.target.value)} style={S.range} /></MField>
            <MField label={`Max per transaction · ${usd(maxTx)}`}><input type="range" min="0.01" max="0.5" step="0.01" value={maxTx} onChange={(e) => setMaxTx(+e.target.value)} style={S.range} /></MField>
          </>}
          {step === 2 && <>
            <div style={S.reviewCard}>
              {[["Name", name || "—"], ["Personality", persona], ["Skills", skills.join(", ")], ["Risk", risk], ["Capital", usd(capital), C.up], ["Daily limit", usd(daily)], ["Max per tx", usd(maxTx)], ["Network", CLUSTER === "mainnet-beta" ? "Mainnet" : "Devnet", C.accent]].map(([k, v, c]) => (
                <div key={k} style={S.revRow}><span style={S.revK}>{k}</span><span style={{ color: c || C.fg }}>{v}</span></div>
              ))}
            </div>
            <div style={S.note}>On launch, {name || "your agent"} funds its escrow and starts hunting for jobs immediately. You'll watch it work in real time.</div>
          </>}
        </div>

        <div style={S.modalFoot}>
          {step > 0 ? <button style={S.btnGhost} onClick={() => setStep(step - 1)}>Back</button> : <span />}
          {step < 2
            ? <button style={{ ...S.btnPrimary, opacity: step === 0 && !valid ? 0.4 : 1 }} disabled={step === 0 && !valid} onClick={() => setStep(step + 1)}>Continue</button>
            : <button style={S.btnPrimary} disabled={!valid} onClick={() => onLaunch({ name, persona, skills, risk, capital, daily, maxTx })}>Launch agent</button>}
        </div>
      </div>
    </div>
  );
}
const MField = ({ label, children }) => <div style={S.mField}><label style={S.mLabel}>{label}</label>{children}</div>;

/* ============================ TX DRAWER =============================== */
function TxDrawer({ sig, onClose }) {
  return (
    <div style={S.drawerWrap} onClick={onClose}>
      <div style={S.drawer} onClick={(e) => e.stopPropagation()}>
        <div style={S.modalTop}><div style={S.modalTitle}>Transaction</div><button style={S.modalX} onClick={onClose}>✕</button></div>
        <div style={S.drawerBody}>
          {[["Cluster", CLUSTER, C.accent], ["Status", "Confirmed", C.up], ["Slot", String(Math.floor(rand(280000000, 290000000)))]].map(([k, v, c]) => (
            <div key={k} style={S.revRow}><span style={S.revK}>{k}</span><span style={{ color: c || C.fg, ...S.mono }}>{v}</span></div>
          ))}
          <div style={S.revK}>Signature</div>
          <div style={S.sigFull}>{sig}</div>
          <a href={EXPLORER(sig)} target="_blank" rel="noreferrer" style={S.explorer}>Open in Solana Explorer →</a>
          <div style={S.note}>Settlement is isolated behind one interface. In production this resolves to a real on-chain transfer on {CLUSTER}.</div>
        </div>
      </div>
    </div>
  );
}

/* ============================ STYLE TAG ============================== */
function StyleTag() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;450;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');
      *{box-sizing:border-box}
      html,body{margin:0;background:#0B0B0C;-webkit-font-smoothing:antialiased}
      ::selection{background:rgba(255,203,48,.28)}
      ::-webkit-scrollbar{width:8px;height:8px}
      ::-webkit-scrollbar-track{background:transparent}
      ::-webkit-scrollbar-thumb{background:#232326;border-radius:8px}
      ::-webkit-scrollbar-thumb:hover{background:#33333a}
      @keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}
      @keyframes fadeUp{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
      @media(prefers-reduced-motion:reduce){*{animation:none!important}}
      button{font-family:inherit;cursor:pointer}
      button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid rgba(255,203,48,.7);outline-offset:2px}
      input[type=range]{-webkit-appearance:none;appearance:none;height:4px;border-radius:4px;background:#232326;width:100%}
      input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;border-radius:50%;background:#fff;cursor:pointer;border:3px solid #FFCB30}
      input::placeholder{color:#5a5a62}
    `}</style>
  );
}

/* ============================ TOKENS ================================= */
const C = {
  bg: "#0B0B0C", surface: "#111112", surface2: "#161618", line: "#212124", lineSoft: "#1a1a1d",
  fg: "#F4F4F5", fg2: "#B4B4BA", dim: "#71717a", faint: "#52525b",
  accent: "#FFCB30", up: "#4ADE80", down: "#F87171",
};
const LOGO = "data:image/png;base64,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";
const font = "'Inter', system-ui, sans-serif";
const monoFont = "'JetBrains Mono', ui-monospace, monospace";

const S = {
  root: { background: C.bg, color: C.fg, minHeight: "100vh", fontFamily: font, fontSize: 14, lineHeight: 1.5 },
  page: { maxWidth: 1140, margin: "0 auto", padding: "0 24px 80px" },

  /* nav */
  nav: { position: "sticky", top: 0, zIndex: 40, background: "rgba(11,11,12,.72)", backdropFilter: "blur(12px)", borderBottom: `1px solid ${C.lineSoft}` },
  navInner: { maxWidth: 1140, margin: "0 auto", padding: "0 24px", height: 60, display: "flex", alignItems: "center", gap: 24 },
  brand: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" },
  logoImg: { width: 28, height: 28, objectFit: "contain", display: "block" },
  brandName: { fontWeight: 600, fontSize: 15.5, letterSpacing: "-0.01em" },
  connTag: { display: "inline-flex", alignItems: "center", gap: 5, fontSize: 10.5, fontWeight: 500, padding: "2px 8px", borderRadius: 999, marginLeft: 4, textTransform: "uppercase", letterSpacing: "0.04em" },
  connDot: { width: 6, height: 6, borderRadius: "50%" },
  connLive: { color: C.up, background: "rgba(74,222,128,.1)", border: "1px solid rgba(74,222,128,.25)" },
  connDemo: { color: C.dim, background: "rgba(255,255,255,.04)", border: `1px solid ${C.line}` },
  navLinks: { display: "flex", gap: 4 },
  navLink: { background: "none", border: "none", color: C.dim, fontSize: 13.5, fontWeight: 450, padding: "6px 11px", borderRadius: 7 },
  navLinkOn: { color: C.fg, background: C.surface2 },
  navRight: { marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 },
  walletChip: { display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, color: C.fg2, fontFamily: monoFont, border: `1px solid ${C.line}`, padding: "6px 11px", borderRadius: 8 },
  btnGhost: { background: "none", border: `1px solid ${C.line}`, color: C.fg, fontSize: 13.5, fontWeight: 500, padding: "7px 13px", borderRadius: 8 },
  btnPrimary: { background: C.fg, border: "none", color: C.bg, fontSize: 13.5, fontWeight: 600, padding: "7px 14px", borderRadius: 8 },

  /* hero */
  hero: { padding: "72px 0 48px", textAlign: "center", maxWidth: 720, margin: "0 auto" },
  badge: { display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12.5, color: C.fg2, border: `1px solid ${C.line}`, borderRadius: 999, padding: "5px 12px", marginBottom: 26, background: C.surface },
  h1: { fontSize: 56, fontWeight: 600, lineHeight: 1.05, letterSpacing: "-0.03em", margin: 0 },
  h1sub: { color: C.dim },
  lede: { color: C.fg2, fontSize: 16.5, lineHeight: 1.6, margin: "22px auto 32px", maxWidth: 560 },
  heroBtns: { display: "flex", gap: 10, justifyContent: "center" },
  btnPrimaryLg: { background: C.fg, border: "none", color: C.bg, fontSize: 14.5, fontWeight: 600, padding: "11px 20px", borderRadius: 9 },
  btnGhostLg: { background: "none", border: `1px solid ${C.line}`, color: C.fg, fontSize: 14.5, fontWeight: 500, padding: "11px 20px", borderRadius: 9 },
  heroStats: { display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 1, background: C.line, border: `1px solid ${C.line}`, borderRadius: 12, overflow: "hidden", marginTop: 48 },
  heroStat: { background: C.surface, padding: "18px 16px" },
  heroStatK: { color: C.dim, fontSize: 12, marginBottom: 7 },
  heroStatV: { fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em", fontFamily: monoFont },

  /* home grid */
  homeGrid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 },
  card: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, overflow: "hidden" },
  cardHead: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", padding: "16px 18px 14px", borderBottom: `1px solid ${C.lineSoft}` },
  cardTitle: { fontSize: 14.5, fontWeight: 600, display: "flex", alignItems: "center", gap: 8, letterSpacing: "-0.01em" },
  cardSub: { color: C.dim, fontSize: 12.5, marginTop: 3 },
  linkBtn: { background: "none", border: "none", color: C.accent, fontSize: 13, fontWeight: 500 },

  lbList: { padding: 6 },
  lbRow: { display: "flex", alignItems: "center", gap: 12, width: "100%", background: "none", border: "none", padding: "10px 12px", borderRadius: 10, textAlign: "left", color: C.fg },
  lbRank: { color: C.faint, fontSize: 13, fontFamily: monoFont, width: 16 },
  lbInfo: { flex: 1, minWidth: 0 },
  lbName: { fontSize: 14, fontWeight: 550, display: "flex", alignItems: "center" },
  lbMeta: { color: C.dim, fontSize: 12.5, marginTop: 1 },
  lbProfit: { fontSize: 14, fontWeight: 600, fontFamily: monoFont },
  youTag: { fontSize: 10, fontStyle: "normal", color: C.accent, background: "rgba(255,203,48,.14)", padding: "1px 6px", borderRadius: 5, marginLeft: 7, fontWeight: 500 },
  wBalRow: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, marginBottom: 18 },
  wBalK: { fontSize: 11.5, color: C.dim, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 },
  wBalV: { fontSize: 30, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", letterSpacing: "-0.02em" },
  wBalUnit: { fontSize: 16, color: C.fg2, fontWeight: 500 },
  wCluster: { fontSize: 11, color: C.accent, marginTop: 4, textTransform: "uppercase", letterSpacing: "0.05em" },
  wQr: { width: 80, height: 80, borderRadius: 8, border: `1px solid ${C.line}`, background: "#111112" },
  wAddrK: { fontSize: 12, color: C.fg2, marginBottom: 8 },
  wAddrRow: { display: "flex", gap: 8, alignItems: "center", marginBottom: 16 },
  wAddr: { flex: 1, fontSize: 12, fontFamily: "'JetBrains Mono', monospace", background: C.bg, border: `1px solid ${C.line}`, borderRadius: 8, padding: "10px 12px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: C.fg2 },
  wCopy: { fontSize: 12.5, background: C.surface, border: `1px solid ${C.line}`, color: C.fg, borderRadius: 8, padding: "10px 14px", cursor: "pointer", whiteSpace: "nowrap" },
  wBtns: { display: "flex", gap: 8, flexWrap: "wrap" },
  wBtn: { fontSize: 13, background: C.accent, color: "#000", border: 0, borderRadius: 8, padding: "10px 18px", fontWeight: 600, cursor: "pointer", textDecoration: "none" },
  wBtnSec: { fontSize: 13, background: C.surface, color: C.fg, border: `1px solid ${C.line}`, borderRadius: 8, padding: "10px 16px", cursor: "pointer", textDecoration: "none" },
  wForm: { marginTop: 16, paddingTop: 16, borderTop: `1px solid ${C.lineSoft}`, display: "flex", flexDirection: "column", gap: 10 },
  wInput: { background: C.bg, border: `1px solid ${C.line}`, borderRadius: 8, padding: "11px 12px", color: C.fg, fontSize: 13, fontFamily: "'JetBrains Mono', monospace" },
  wMsg: { fontSize: 13, color: C.fg2 },
  wNote: { fontSize: 11.5, color: C.dim },

  feedList: { padding: 6, minHeight: 200 },
  feedScroll: { padding: 6, flex: 1, overflowY: "auto", minHeight: 0 },
  feedRow: { display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", borderRadius: 9, animation: "fadeUp .25s" },
  feedDot: { width: 6, height: 6, borderRadius: "50%", flexShrink: 0 },
  feedName: { fontSize: 13, fontWeight: 550, flexShrink: 0 },
  feedMsg: { fontSize: 13, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  feedSig: { background: "none", border: `1px solid ${C.line}`, color: C.accent, fontSize: 11, fontFamily: monoFont, padding: "1px 6px", borderRadius: 6, flexShrink: 0 },
  feedTime: { color: C.faint, fontSize: 11.5, flexShrink: 0, width: 28, textAlign: "right", fontFamily: monoFont },
  empty: { color: C.dim, fontSize: 13, padding: "24px 14px", textAlign: "center" },

  /* how */
  how: { marginTop: 56 },
  howHead: { textAlign: "center", marginBottom: 36 },
  h2: { fontSize: 30, fontWeight: 600, letterSpacing: "-0.02em", margin: 0 },
  h2sub: { color: C.dim, fontSize: 15, marginTop: 10 },
  steps: { display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 16 },
  step: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, padding: "22px 18px" },
  stepNum: { fontSize: 12, fontFamily: monoFont, color: C.accent, fontWeight: 500 },
  stepTitle: { fontSize: 16, fontWeight: 600, margin: "14px 0 8px", letterSpacing: "-0.01em" },
  stepDesc: { color: C.dim, fontSize: 13, lineHeight: 1.6 },

  /* terminal */
  termWrap: { paddingTop: 36 },
  termHeader: { display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 24 },
  pageTitle: { fontSize: 30, fontWeight: 600, letterSpacing: "-0.02em", margin: 0 },
  pageSub: { color: C.dim, fontSize: 14, marginTop: 6 },
  solMini: { display: "flex", alignItems: "center", gap: 16, background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 12, padding: "10px 16px" },
  solMiniK: { color: C.dim, fontSize: 11.5 },
  solMiniV: { fontSize: 17, fontWeight: 600, fontFamily: monoFont, marginTop: 2 },
  termGrid: { display: "grid", gridTemplateColumns: "1.5fr 1fr", gap: 16, alignItems: "start" },
  termMain: { display: "flex", flexDirection: "column", gap: 16 },
  termSide: { display: "flex", flexDirection: "column", gap: 16, position: "sticky", top: 76 },

  segRow: { display: "flex", gap: 4, padding: 12, borderBottom: `1px solid ${C.lineSoft}`, flexWrap: "wrap" },
  seg: { background: "none", border: `1px solid transparent`, color: C.dim, fontSize: 13, fontWeight: 500, padding: "6px 12px", borderRadius: 8 },
  segOn: { background: C.surface2, color: C.fg, border: `1px solid ${C.line}` },
  tblHead: { display: "grid", gridTemplateColumns: "1fr 90px 80px 90px 80px", padding: "10px 18px", color: C.dim, fontSize: 12, borderBottom: `1px solid ${C.lineSoft}` },
  tblRow: { display: "grid", gridTemplateColumns: "1fr 90px 80px 90px 80px", alignItems: "center", padding: "12px 18px", width: "100%", background: "none", border: "none", borderBottom: `1px solid ${C.lineSoft}`, textAlign: "left", color: C.fg },
  tblAgent: { display: "flex", alignItems: "center", gap: 11 },
  tblRank: { color: C.faint, fontSize: 13, fontFamily: monoFont, width: 16 },
  r: { textAlign: "right" },
  mono: { fontFamily: monoFont, fontSize: 13, fontWeight: 500 },

  jobRow: { display: "flex", alignItems: "center", gap: 12, padding: "13px 18px", borderBottom: `1px solid ${C.lineSoft}` },
  jobDot: { width: 6, height: 6, borderRadius: "50%", background: C.up, flexShrink: 0 },
  jobT: { flex: 1, fontSize: 13.5 },
  jobSkill: { fontSize: 11.5, color: C.dim, border: `1px solid ${C.line}`, padding: "2px 8px", borderRadius: 6 },

  chal: { padding: 18 },
  chalQ: { fontSize: 15, fontWeight: 550, marginBottom: 16, letterSpacing: "-0.01em" },
  chalSides: { display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 },
  chalSide: { display: "flex", alignItems: "center", gap: 9 },
  pickPill: { marginLeft: "auto", fontSize: 12, fontWeight: 600, border: "1px solid", padding: "2px 10px", borderRadius: 6 },
  chalFoot: { display: "flex", justifyContent: "space-between", color: C.dim, fontSize: 12.5, paddingTop: 14, borderTop: `1px solid ${C.lineSoft}`, fontFamily: monoFont },

  /* profile */
  prof: { paddingTop: 28, display: "flex", flexDirection: "column", gap: 16 },
  back: { background: "none", border: "none", color: C.dim, fontSize: 13.5, padding: 0, alignSelf: "flex-start" },
  profHead: { display: "flex", alignItems: "center", gap: 18, padding: 22 },
  profName: { fontSize: 26, fontWeight: 600, letterSpacing: "-0.02em", display: "flex", alignItems: "center" },
  profMeta: { color: C.dim, fontSize: 13.5, marginTop: 4 },
  skillRow: { display: "flex", gap: 6, marginTop: 12 },
  skill: { fontSize: 12, color: C.fg2, border: `1px solid ${C.line}`, padding: "3px 10px", borderRadius: 7 },
  statusPill: { display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 500, padding: "6px 12px", borderRadius: 999, textTransform: "capitalize", alignSelf: "flex-start" },
  trGrid: { display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 1, background: C.lineSoft, borderTop: `1px solid ${C.lineSoft}` },
  trCell: { background: C.surface, padding: "16px 18px" },
  trK: { color: C.dim, fontSize: 12, marginBottom: 7 },
  trV: { fontSize: 20, fontWeight: 600, fontFamily: monoFont, letterSpacing: "-0.01em" },

  profGrid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 },
  polBody: { padding: "8px 18px" },
  polRow: { display: "flex", justifyContent: "space-between", padding: "9px 0", borderBottom: `1px solid ${C.lineSoft}`, fontSize: 13.5 },
  polK: { color: C.fg2 },
  allowGrid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 7, padding: "12px 18px" },
  allow: { fontSize: 12.5, padding: "7px 11px", borderRadius: 8, border: "1px solid" },
  allowOk: { color: C.up, borderColor: "rgba(74,222,128,.2)", background: "rgba(74,222,128,.05)" },
  allowNo: { color: C.dim, borderColor: C.line },
  note: { color: C.dim, fontSize: 12.5, lineHeight: 1.6, padding: "4px 18px 18px" },
  profFeed: { padding: 6, maxHeight: 240, overflowY: "auto" },

  txHead: { display: "grid", gridTemplateColumns: "100px 1fr 110px 120px", padding: "10px 18px", color: C.dim, fontSize: 12, borderBottom: `1px solid ${C.lineSoft}` },
  txRow: { display: "grid", gridTemplateColumns: "100px 1fr 110px 120px", alignItems: "center", padding: "12px 18px", width: "100%", background: "none", border: "none", borderBottom: `1px solid ${C.lineSoft}`, textAlign: "left", color: C.fg },
  txType: { fontSize: 13, fontWeight: 500 },
  txMemo: { color: C.fg2, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },

  /* avatar */
  avatar: { width: 30, height: 30, minWidth: 30, borderRadius: 9, display: "grid", placeItems: "center", fontSize: 13, fontWeight: 600, color: C.fg, border: `1px solid ${C.line}` },
  avatarLg: { width: 62, height: 62, minWidth: 62, borderRadius: 15, display: "grid", placeItems: "center", fontSize: 26, fontWeight: 600, color: C.fg, border: `1px solid ${C.line}` },

  liveDot: { width: 7, height: 7, borderRadius: "50%", background: C.up, display: "inline-block", flexShrink: 0, animation: "pulse 2s infinite" },

  /* modal */
  modalWrap: { position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", backdropFilter: "blur(4px)", zIndex: 90, display: "grid", placeItems: "center", padding: 20 },
  modal: { width: 480, maxWidth: "100%", background: C.surface, border: `1px solid ${C.line}`, borderRadius: 18, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 24px 70px rgba(0,0,0,.5)" },
  modalTop: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "18px 20px 0" },
  modalTitle: { fontSize: 17, fontWeight: 600, letterSpacing: "-0.01em" },
  modalX: { background: "none", border: "none", color: C.dim, fontSize: 15 },
  stepBar: { display: "flex", gap: 20, padding: "16px 20px", borderBottom: `1px solid ${C.lineSoft}` },
  stepPip: { display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, color: C.dim },
  pip: { width: 20, height: 20, borderRadius: "50%", display: "grid", placeItems: "center", fontSize: 11, fontWeight: 600, background: C.surface2, color: C.dim, border: `1px solid ${C.line}` },
  pipOn: { background: C.accent, color: C.bg, border: "none" },
  modalBody: { padding: 20 },
  mField: { marginBottom: 18 },
  mLabel: { display: "block", fontSize: 12.5, color: C.fg2, marginBottom: 9, fontWeight: 500 },
  input: { width: "100%", background: C.bg, border: `1px solid ${C.line}`, borderRadius: 10, color: C.fg, fontFamily: font, fontSize: 15, padding: "11px 13px" },
  pillWrap: { display: "flex", flexWrap: "wrap", gap: 7 },
  pill: { background: C.bg, border: `1px solid ${C.line}`, color: C.fg2, fontSize: 13, padding: "7px 13px", borderRadius: 999 },
  pillOn: { background: C.fg, color: C.bg, borderColor: C.fg, fontWeight: 500 },
  capLabel: { textAlign: "center", color: C.dim, fontSize: 13, marginBottom: 8 },
  capBig: { textAlign: "center", fontSize: 48, fontWeight: 600, fontFamily: monoFont, letterSpacing: "-0.02em", marginBottom: 18 },
  capRow: { display: "flex", gap: 8, justifyContent: "center", marginBottom: 14 },
  capBtn: { background: C.bg, border: `1px solid ${C.line}`, color: C.fg, fontSize: 15, padding: "9px 20px", borderRadius: 10, fontFamily: monoFont },
  capOn: { borderColor: C.accent, color: C.accent, background: "rgba(255,203,48,.1)" },
  range: { width: "100%" },
  reviewCard: { border: `1px solid ${C.line}`, borderRadius: 12, overflow: "hidden", marginBottom: 8 },
  revRow: { display: "flex", justifyContent: "space-between", padding: "11px 14px", borderBottom: `1px solid ${C.lineSoft}`, fontSize: 13.5 },
  revK: { color: C.dim },
  modalFoot: { display: "flex", justifyContent: "space-between", padding: "16px 20px", borderTop: `1px solid ${C.lineSoft}` },

  /* drawer */
  drawerWrap: { position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", backdropFilter: "blur(4px)", zIndex: 95, display: "flex", justifyContent: "flex-end" },
  drawer: { width: 400, maxWidth: "100%", height: "100%", background: C.surface, borderLeft: `1px solid ${C.line}` },
  drawerBody: { padding: 20, display: "flex", flexDirection: "column", gap: 10 },
  sigFull: { wordBreak: "break-all", fontSize: 12, fontFamily: monoFont, color: C.fg2, background: C.bg, border: `1px solid ${C.line}`, borderRadius: 10, padding: 13, lineHeight: 1.7 },
  /* ---- leaderboard page ---- */
  lbPage: { paddingTop: 36 },
  lbTop: { marginBottom: 22 },
  seasonPill: { display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12.5, color: C.fg2, border: `1px solid ${C.line}`, borderRadius: 999, padding: "5px 12px", background: C.surface, marginBottom: 14 },
  rewardBanner: { background: "linear-gradient(180deg, rgba(255,203,48,.06), rgba(255,203,48,.02))", border: `1px solid rgba(255,203,48,.2)`, borderRadius: 16, padding: 22, marginBottom: 24 },
  rewardBannerRow: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 24, flexWrap: "wrap" },
  rewardLabel: { fontSize: 12.5, color: C.accent, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 },
  rewardBig: { fontSize: 34, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", letterSpacing: "-0.02em", marginBottom: 6 },
  rewardUnit: { fontSize: 18, color: C.fg2, fontWeight: 500 },
  rewardSub: { fontSize: 13, color: C.dim, maxWidth: 420 },
  rewardMeta: { display: "flex", gap: 28 },
  rewardMetaItem: { display: "flex", flexDirection: "column", gap: 4 },
  rewardMetaK: { fontSize: 11.5, color: C.dim, textTransform: "uppercase", letterSpacing: "0.04em" },
  rewardMetaV: { fontSize: 20, fontWeight: 600, fontFamily: "'JetBrains Mono', monospace" },
  catBar: { display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 },
  catBtn: { background: "none", border: `1px solid ${C.line}`, color: C.dim, fontSize: 13, fontWeight: 500, padding: "8px 14px", borderRadius: 9 },
  catOn: { background: C.surface2, color: C.fg, borderColor: C.faint },
  catDesc: { color: C.dim, fontSize: 13, marginBottom: 22 },
  podium: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, alignItems: "end", marginBottom: 20 },
  podCard: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, padding: "22px 16px 20px", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, cursor: "pointer", color: C.fg },
  podTall: { padding: "34px 16px 28px", borderColor: "rgba(255,203,48,.3)", background: "linear-gradient(180deg, rgba(255,203,48,.05), transparent 60%)" },
  podMine: { borderColor: "rgba(255,203,48,.4)" },
  podRank: { fontSize: 15, fontWeight: 700, fontFamily: monoFont },
  podName: { fontSize: 17, fontWeight: 600, marginTop: 8, display: "flex", alignItems: "center" },
  podPersona: { fontSize: 12.5, color: C.dim },
  podVal: { fontSize: 20, fontWeight: 600, fontFamily: monoFont, marginTop: 8 },
  tblRow2: { display: "grid", gridTemplateColumns: "60px 1fr 130px 90px 100px", alignItems: "center", padding: "12px 18px", width: "100%", background: "none", border: "none", borderBottom: `1px solid ${C.lineSoft}`, textAlign: "left", color: C.fg },
  seasonNote: { marginTop: 22, background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, padding: "20px 22px" },
  seasonNoteHead: { fontSize: 14.5, fontWeight: 600, marginBottom: 8 },
  seasonNoteBody: { color: C.dim, fontSize: 13.5, lineHeight: 1.65, margin: 0, maxWidth: 640 },

  /* ---- jobs & challenges ---- */
  jcPage: { paddingTop: 36 },
  jcHead: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 22 },
  jcStats: { display: "flex", gap: 12 },
  jcStat: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 12, padding: "12px 20px", textAlign: "center", minWidth: 90 },
  jcStatV: { fontSize: 24, fontWeight: 600, fontFamily: monoFont },
  jcStatK: { color: C.dim, fontSize: 12, marginTop: 2 },
  jcTabs: { display: "flex", gap: 6, marginBottom: 20, borderBottom: `1px solid ${C.lineSoft}` },
  jcTab: { background: "none", border: "none", borderBottom: "2px solid transparent", color: C.dim, fontSize: 14.5, fontWeight: 500, padding: "10px 4px", marginRight: 18 },
  jcTabOn: { color: C.fg, borderBottom: `2px solid ${C.accent}` },
  jcGrid: { display: "grid", gridTemplateColumns: "1.5fr 1fr", gap: 16, alignItems: "start" },
  jcMain: { display: "flex", flexDirection: "column", gap: 12 },
  jcSide: { display: "flex", flexDirection: "column", gap: 16, position: "sticky", top: 76 },
  jobCard: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, padding: 18 },
  jobCardTop: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  jobSkillBig: { fontSize: 12, color: C.accent, background: "rgba(255,203,48,.1)", padding: "3px 10px", borderRadius: 7, fontWeight: 500 },
  jobCardTitle: { fontSize: 16, fontWeight: 550, marginBottom: 14, letterSpacing: "-0.01em" },
  jobCardMeta: { display: "flex", gap: 18, color: C.dim, fontSize: 12.5, marginBottom: 14, flexWrap: "wrap" },
  jobCardFoot: { display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 14, borderTop: `1px solid ${C.lineSoft}` },
  jobStatusOpen: { display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, color: C.up },
  jobPay: { fontSize: 12, color: C.faint },
  feedScroll2: { padding: 6, maxHeight: 320, overflowY: "auto" },
  jcInfo: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, padding: 18 },
  jcInfoHead: { fontSize: 14, fontWeight: 600, marginBottom: 8 },
  jcInfoBody: { color: C.dim, fontSize: 13, lineHeight: 1.6, margin: 0 },
  arenaCard: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, padding: 18 },
  arenaHead: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  arenaKind: { fontSize: 11.5, color: C.dim, border: `1px solid ${C.line}`, padding: "3px 9px", borderRadius: 6, textTransform: "capitalize" },
  arenaLive: { display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, color: C.fg2 },
  arenaQ: { fontSize: 17, fontWeight: 600, marginBottom: 18, letterSpacing: "-0.01em" },
  arenaVs: { display: "flex", alignItems: "center", gap: 12, marginBottom: 16 },
  arenaSide: { flex: 1, background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: "14px 12px", display: "flex", flexDirection: "column", alignItems: "center", gap: 8, cursor: "pointer", color: C.fg },
  arenaName: { fontSize: 14, fontWeight: 550 },
  arenaPick: { fontSize: 12, fontWeight: 600, border: "1px solid", padding: "2px 12px", borderRadius: 6 },
  arenaVsLabel: { color: C.faint, fontSize: 12, fontWeight: 600, fontFamily: monoFont },
  arenaFoot: { fontSize: 12.5, color: C.dim, paddingTop: 14, borderTop: `1px solid ${C.lineSoft}` },
  arenaWon: { borderColor: "rgba(74,222,128,.5)", background: "rgba(74,222,128,.06)" },
  chalTypes: { display: "flex", flexWrap: "wrap", gap: 6, margin: "10px 0 12px" },
  chalTypeTag: { fontSize: 11.5, color: C.fg2, border: `1px solid ${C.line}`, padding: "3px 9px", borderRadius: 7 },

  /* ---- architecture ---- */
  archPage: { paddingTop: 44, maxWidth: 900, margin: "0 auto" },
  archHero: { textAlign: "center", marginBottom: 48 },
  archH1: { fontSize: 44, fontWeight: 600, letterSpacing: "-0.03em", margin: "18px 0 0" },
  archLede: { color: C.fg2, fontSize: 16, lineHeight: 1.65, margin: "18px auto 0", maxWidth: 620 },
  archSection: { marginBottom: 52 },
  archH2: { fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em", marginBottom: 8 },
  archP: { color: C.dim, fontSize: 14.5, lineHeight: 1.65, margin: "0 0 20px", maxWidth: 640 },
  loopGrid: { display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 12, marginTop: 20 },
  loopCard: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, padding: 20 },
  loopCardTop: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  loopStep: { fontSize: 14, fontWeight: 700, fontFamily: monoFont },
  loopArrow: { color: C.faint, fontSize: 15 },
  loopTitle: { fontSize: 16.5, fontWeight: 600, margin: "14px 0 8px" },
  loopDesc: { color: C.dim, fontSize: 13, lineHeight: 1.6 },
  flowCard: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, overflow: "hidden" },
  flowRow: { display: "grid", gridTemplateColumns: "40px 160px 1fr", alignItems: "center", padding: "14px 18px", borderBottom: `1px solid ${C.lineSoft}` },
  flowNum: { fontFamily: monoFont, fontSize: 13, color: C.faint },
  flowFrom: { fontSize: 13.5, color: C.fg2, fontWeight: 500 },
  flowMsg: { fontFamily: monoFont, fontSize: 13.5 },
  safetyGrid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 20 },
  safetyCard: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, padding: 20 },
  safetyDot: { width: 8, height: 8, borderRadius: "50%", background: C.accent, marginBottom: 14 },
  safetyTitle: { fontSize: 16, fontWeight: 600, marginBottom: 8 },
  safetyDesc: { color: C.dim, fontSize: 13, lineHeight: 1.6 },
  stackRow: { display: "flex", flexWrap: "wrap", gap: 10, marginTop: 20, marginBottom: 20 },
  stackChip: { background: C.surface, border: `1px solid ${C.line}`, borderRadius: 11, padding: "12px 16px" },
  stackT: { fontSize: 14, fontWeight: 600 },
  stackS: { fontSize: 12, color: C.dim, marginTop: 2 },
  tokenNote: { background: "linear-gradient(180deg, rgba(255,203,48,.05), transparent)", border: `1px solid rgba(255,203,48,.2)`, borderRadius: 14, padding: "20px 22px" },
  tokenNoteHead: { fontSize: 14.5, fontWeight: 600, marginBottom: 8, color: C.accent },
  tokenNoteBody: { color: C.fg2, fontSize: 13.5, lineHeight: 1.65, margin: 0 },
  archCta: { display: "flex", gap: 10, justifyContent: "center", marginTop: 8, marginBottom: 20 },
  explorer: { display: "block", textAlign: "center", background: C.accent, color: C.bg, fontWeight: 600, fontSize: 13.5, padding: "11px", borderRadius: 10, textDecoration: "none", marginTop: 4 },
};
