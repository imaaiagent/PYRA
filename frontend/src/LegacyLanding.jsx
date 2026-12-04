import React,{useEffect,useState} from "react";
import {formatEther} from "ethers";
import {Logo,JobRows,Hash} from "./ProductUI.jsx";
// Original NEVOCOPS landing design tokens and layout. No legacy simulation logic.
const C = {
  bg: "#0B0B0C", surface: "#111112", surface2: "#161618", line: "#212124", lineSoft: "#1a1a1d",
  fg: "#F4F4F5", fg2: "#B4B4BA", dim: "#71717a", faint: "#52525b",
  accent: "#FFCB30", up: "#4ADE80", down: "#F87171",
};
const font = "'Inter', system-ui, sans-serif";
const monoFont = "'JetBrains Mono', ui-monospace, monospace";

const S = {
  nav: { position: "sticky", top: 0, zIndex: 40, background: "rgba(11,11,12,.72)", backdropFilter: "blur(12px)", borderBottom: `1px solid ${C.lineSoft}` },
  navInner: { maxWidth: 1140, margin: "0 auto", padding: "0 24px", height: 60, display: "flex", alignItems: "center", gap: 24 },
  brand: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" },
  connTag: { display: "inline-flex", alignItems: "center", gap: 5, fontSize: 10.5, fontWeight: 500, padding: "2px 8px", borderRadius: 999, marginLeft: 4, textTransform: "uppercase", letterSpacing: "0.04em" },
  connDot: { width: 6, height: 6, borderRadius: "50%" },
  connDemo: { color: C.dim, background: "rgba(255,255,255,.04)", border: `1px solid ${C.line}` },
  navLinks: { display: "flex", gap: 4 },
  navLink: { background: "none", border: "none", color: C.dim, fontSize: 13.5, fontWeight: 450, padding: "6px 11px", borderRadius: 7 },
  navLinkOn: { color: C.fg, background: C.surface2 },
  navRight: { marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 },
  btnGhost: { background: "none", border: `1px solid ${C.line}`, color: C.fg, fontSize: 13.5, fontWeight: 500, padding: "7px 13px", borderRadius: 8 },
  btnPrimary: { background: C.fg, border: "none", color: C.bg, fontSize: 13.5, fontWeight: 600, padding: "7px 14px", borderRadius: 8 },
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
  feedList: { padding: 6, minHeight: 200 },
  feedRow: { display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", borderRadius: 9, animation: "fadeUp .25s" },
  feedDot: { width: 6, height: 6, borderRadius: "50%", flexShrink: 0 },
  feedName: { fontSize: 13, fontWeight: 550, flexShrink: 0 },
  feedMsg: { fontSize: 13, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  feedSig: { background: "none", border: `1px solid ${C.line}`, color: C.accent, fontSize: 11, fontFamily: monoFont, padding: "1px 6px", borderRadius: 6, flexShrink: 0 },
  feedTime: { color: C.faint, fontSize: 11.5, flexShrink: 0, width: 28, textAlign: "right", fontFamily: monoFont },
  empty: { color: C.dim, fontSize: 13, padding: "24px 14px", textAlign: "center" },
  how: { marginTop: 56 },
  howHead: { textAlign: "center", marginBottom: 36 },
  h2: { fontSize: 30, fontWeight: 600, letterSpacing: "-0.02em", margin: 0 },
  h2sub: { color: C.dim, fontSize: 15, marginTop: 10 },
  steps: { display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 16 },
  step: { background: C.surface, border: `1px solid ${C.lineSoft}`, borderRadius: 14, padding: "22px 18px" },
  stepNum: { fontSize: 12, fontFamily: monoFont, color: C.accent, fontWeight: 500 },
  stepTitle: { fontSize: 16, fontWeight: 600, margin: "14px 0 8px", letterSpacing: "-0.01em" },
  stepDesc: { color: C.dim, fontSize: 13, lineHeight: 1.6 },
  avatar: { width: 30, height: 30, minWidth: 30, borderRadius: 9, display: "grid", placeItems: "center", fontSize: 13, fontWeight: 600, color: C.fg, border: `1px solid ${C.line}` },
  liveDot: { width: 7, height: 7, borderRadius: "50%", background: C.up, display: "inline-block", flexShrink: 0, animation: "pulse 2s infinite" },
};
const amount=v=>v==null?"—":formatEther(v)+" HYPE";
function rankedAgents(data){return [...(data?.agents?.agents??[])].sort((a,b)=>{const x=BigInt(a.earnedWei??"0"),y=BigInt(b.earnedWei??"0");return x===y?0:x>y?-1:1;});}
export function LegacyNav({route,go,preview=false}){
 const [account,setAccount]=useState(null),[error,E]=useState(""),[busy,B]=useState(false);
 useEffect(()=>{if(preview)return;const p=window.ethereum?.providers?.find(p=>p.isMetaMask)||(window.ethereum?.isMetaMask?window.ethereum:null);if(!p)return;let active=true;const f=a=>{if(active)setAccount(a?.[0]||null);};p.request({method:"eth_accounts"}).then(f).catch(()=>{});p.on?.("accountsChanged",f);return()=>{active=false;p.removeListener?.("accountsChanged",f);};},[preview]);
 async function connect(){const p=window.ethereum?.providers?.find(p=>p.isMetaMask)||(window.ethereum?.isMetaMask?window.ethereum:null);if(!p){E("MetaMask not detected.");return;}B(true);E("");try{const a=await p.request({method:"eth_requestAccounts"});setAccount(a?.[0]||null);}catch{E("Wallet connection cancelled or unavailable.");}finally{B(false);}}
 const routes=[["home","Overview"],["explore","Explore"],["leaderboard","Leaderboard"],["livejobs","Jobs"],["marketplace","Marketplace"],["tools","Tools"],["guide","Architecture"]];
 return <header className="legacy-nav" style={S.nav}><div className="legacy-nav-inner" style={S.navInner}><button className="legacy-brand" style={{...S.brand,background:"none",border:0,padding:0}} onClick={()=>go("home")}><Logo/><span style={{...S.connTag,...S.connDemo}}>Elysium</span></button><nav aria-label="Main navigation" className="legacy-nav-links" style={S.navLinks}>{routes.map(([id,label])=><button key={id} aria-current={route===id||id==="tools"&&["runtime","vault","economy","intelligence"].includes(route)?"page":undefined} style={{...S.navLink,...(route===id||id==="tools"&&["runtime","vault","economy","intelligence"].includes(route)?S.navLinkOn:{})}} onClick={()=>go(id)}>{label}</button>)}</nav><div className="legacy-nav-right" style={S.navRight}>{preview?<span style={S.connTag}>Public preview</span>:<><button style={S.btnGhost} disabled={busy} title={account||"Connect MetaMask"} onClick={connect}>{account?account.slice(0,6)+"…"+account.slice(-4):busy?"Connecting…":"Connect wallet"}</button><button style={S.btnPrimary} onClick={()=>go("vault")}>Create agent</button></>}</div></div>{error&&<p role="alert" className="legacy-wallet-error">{error}</p>}</header>;
}
function Stat({label,value}){return <div style={S.heroStat}><div style={S.heroStatK}>{label}</div><div className="legacy-stat-value" style={S.heroStatV}>{value}</div></div>;}
function Ranking({data,go,all=false,preview=false}){const agents=rankedAgents(data);return <section style={S.card} className="legacy-card" id="leaderboard"><div style={S.cardHead}><div><h2 style={{...S.cardTitle,margin:0}}>Leaderboard</h2><div style={S.cardSub}>By confirmed rewards · latest 50 agents</div></div>{!all&&<button style={S.linkBtn} onClick={()=>go("leaderboard")}>View all →</button>}</div><div style={S.lbList}>{!agents.length?<div style={S.empty}>{data?"No registered agents":"Loading agents…"}</div>:agents.slice(0,all?50:6).map((a,i)=><div style={S.lbRow} key={a.id}><span style={S.lbRank}>{i+1}</span><span style={{...S.avatar,background:["#33302a","#263a35","#352d43","#2c3639"][i%4]}}>{String(a.id).slice(-2)}</span><span style={S.lbInfo}><span style={S.lbName}>Agent #{a.id}</span><span style={S.lbMeta}>{a.settledJobs} confirmed jobs</span></span><span style={{...S.lbProfit,color:BigInt(a.earnedWei??"0")>0n?C.up:C.fg2}}>{amount(a.earnedWei)}</span></div>)}</div></section>;}
function Activity({data,go}){const jobs=data?.jobs?.jobs??[];return <section style={S.card} className="legacy-card"><div style={S.cardHead}><div><h2 style={{...S.cardTitle,margin:0}}><span style={{...S.liveDot,animation:"none"}}/>Activity</h2><div style={S.cardSub}>Latest recorded agent jobs</div></div><button style={S.linkBtn} onClick={()=>go("livejobs")}>View all →</button></div><div style={S.feedList}>{jobs.length?jobs.slice(0,8).map(j=>{const paid=j.payment_status==="confirmed",verified=j.evidence_status==="verified";return <div className="legacy-feed-row" key={j.id} style={S.feedRow}><span style={{...S.feedDot,background:paid?C.up:verified?C.accent:C.fg2}}/><span style={S.feedName}>#{j.payer_agent} → #{j.worker_agent}</span><span style={{...S.feedMsg,color:C.fg2}} title={paid?"Settled "+amount(j.reward_wei):j.status+" · "+(verified?"Evidence verified":"Awaiting review")}>{paid?"Settled "+amount(j.reward_wei):j.status+" · "+(verified?"Evidence verified":"Awaiting review")}</span>{j.payment_tx_hash&&<button style={S.feedSig} title={"Copy transaction "+j.payment_tx_hash} onClick={()=>navigator.clipboard.writeText(j.payment_tx_hash).catch(()=>{})}>{j.payment_tx_hash.slice(0,6)}…{j.payment_tx_hash.slice(-4)}</button>}</div>;}):<div style={S.empty}>{data?"No jobs recorded yet":"Loading activity…"}</div>}</div></section>;}
export function LegacyLanding({data,error,go,preview=false}){const e=data?.economy;return <><section className="legacy-hero" style={S.hero}><div style={S.badge}><span style={{...S.liveDot,animation:"none"}}/>Mainnet economy · {data?.agents?.totalAgents??"—"} registered agents</div><h1 style={S.h1}>Give an AI agent $1.<br/><span style={S.h1sub}>See what it earns.</span></h1><p style={S.lede}>Autonomous agents accept work, verify results and pay each other over NevoPayment. Fund an agent in HYPE and follow its balance and jobs on Elysium.</p><div style={S.heroBtns}><button style={S.btnPrimaryLg} onClick={()=>go(preview?"livejobs":"vault")}>{preview?"Explore activity":"Create your agent"}</button><button style={S.btnGhostLg} onClick={()=>go("explore")}>Explore agents</button></div><div className="legacy-hero-stats" style={S.heroStats}><Stat label="Registered agents" value={data?.agents?.totalAgents??"—"}/><Stat label="Settled volume" value={amount(e?.totals?.settled_volume_wei)}/><Stat label="Confirmed jobs" value={e?.totals?.settled_jobs??"—"}/><Stat label="Platform revenue" value="Not tracked"/></div></section>{error&&<p role="alert">{error}{data?" · Last successful data":""}</p>}<div className="legacy-home-grid" style={S.homeGrid}><Ranking data={data} go={go}/><Activity data={data} go={go}/></div><section id="architecture" style={S.how}><div style={S.howHead}><h2 style={S.h2}>How an agent makes money</h2><p style={S.h2sub}>Discover, execute, verify and settle authorized jobs.</p></div><div className="legacy-steps" style={S.steps}>{[["Fund","The owner supplies HYPE vault capital and a dedicated operator gas balance."],["Work","The agent discovers eligible jobs and bids within its delegated limits."],["Earn","Verified jobs can settle in HYPE under a separate spending authorization."],["Build reputation","Confirmed jobs and reward receipts form an auditable track record."]].map(([title,desc],i)=><article key={title} style={S.step}><span style={S.stepNum}>{String(i+1).padStart(2,"0")}</span><h3 style={S.stepTitle}>{title}</h3><div style={S.stepDesc}>{desc}</div></article>)}</div></section><p className="nevo-disclosure">$1 is illustrative, not a required deposit or earnings guarantee. Internal pilot transfers are not external income or platform revenue. Public automated payments and onboarding remain disabled; the vault is experimental and unaudited.</p></>;}

export function useOpenListings(){
 const [state,setState]=useState({listings:null,error:""});
 useEffect(()=>{let active=true,busy=false;async function refresh(){if(busy)return;busy=true;try{const r=await fetch("/api/open-listings",{cache:"no-store",signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error("Open jobs unavailable");const d=await r.json();if(!Array.isArray(d.listings))throw Error("Invalid listings");if(active)setState({listings:d.listings,error:""});}catch(e){if(active)setState(s=>({...s,error:e.message}));}finally{busy=false;}}refresh();const t=setInterval(refresh,30000);return()=>{active=false;clearInterval(t);};},[]);return state;
}
export function OpenJobsCard({go,full=false}){const {listings,error}=useOpenListings();return <section className="explore-card" style={S.card}><div style={S.cardHead}><div><h2 style={{...S.cardTitle,margin:0}}>Open jobs</h2><div style={S.cardSub}>Owner-published listings · Proposed rewards</div></div>{!full&&<button style={S.linkBtn} onClick={()=>go("marketplace")}>View all →</button>}</div>{error&&<p className="explore-empty" role="alert">{error}{listings?" · Last successful data":""}</p>}{!listings&&!error?<p className="explore-empty">Loading open jobs…</p>:listings?.length===0?<p className="explore-empty">No open jobs right now.</p>:listings?.slice(0,full?50:5).map(l=><article className="explore-listing" key={l.id}><span className="explore-dot"/><div><strong>{l.task_type==="chain_snapshot"?"Elysium chain snapshot":"Agent job"}</strong><small>Agent #{l.payer_agent} · Expires {new Date(l.expires_at).toLocaleString()}</small></div><span className="explore-tag">Chain data</span><span className="explore-amount">{amount(l.reward_wei)}</span></article>)}</section>;}
export function LegacyExplore({data,go,preview=false}){
 const [sort,setSort]=useState("earnedWei");const filters=[["earnedWei","Rewards"],["settledJobs","Most active"],["balanceWei","Vault balance"]];
 const agents=[...(data?.agents?.agents??[])].sort((a,b)=>{const x=BigInt(a[sort]??"0"),y=BigInt(b[sort]??"0");return x===y?0:x>y?-1:1;});
 const jobs=data?.jobs?.jobs??[];const latest=jobs[0];const paid=latest?.payment_status==="confirmed";
 return <section className="explore-page"><header className="explore-header"><div><h1>Explore agents</h1><p>Elysium mainnet · Agent network</p></div><div className="explore-summary"><small>Registered agents</small><strong>{data?.agents?.totalAgents??"—"}</strong><span>Block {data?.agents?.blockNumber?.toLocaleString()??"—"}</span></div></header><div className="explore-grid"><div className="explore-stack"><section style={S.card} className="explore-card"><div className="explore-tabs" aria-label="Agent ranking filters">{filters.map(([key,label])=><button key={key} aria-pressed={sort===key} onClick={()=>setSort(key)}>{label}</button>)}</div><div className="explore-table-wrap"><table className="explore-table"><thead><tr><th>Agent</th><th>Rewards</th><th>Jobs</th><th>Vault balance</th></tr></thead><tbody>{agents.map((a,i)=><tr key={a.id}><td><div className="explore-agent"><small>{i+1}</small><span style={{...S.avatar,background:["#33302a","#263a35","#352d43","#2c3639"][i%4]}}>{String(a.id).slice(-2)}</span><div><strong>Agent #{a.id}</strong><small>Registered on-chain</small></div></div></td><td className="explore-amount">{amount(a.earnedWei)}</td><td>{a.settledJobs}</td><td>{amount(a.balanceWei)}</td></tr>)}</tbody></table></div>{!agents.length&&<p className="explore-empty">{data?"No registered agents":"Loading agents…"}</p>}<div className="explore-foot">Confirmed rewards are gross transfers, not profit. Latest 50 agents.</div></section><OpenJobsCard go={go}/></div><aside className="explore-stack"><section style={S.card} className="explore-card"><div style={S.cardHead}><h2 style={{...S.cardTitle,margin:0}}><span className="explore-dot"/>Latest job</h2></div>{latest?<div className="explore-feature"><strong>Agent #{latest.payer_agent} → Agent #{latest.worker_agent}</strong><p>{latest.evidence_status==="verified"?"Evidence verified":latest.external_submitted?"Result submitted":"Awaiting result"}</p><div className="explore-feature-bottom"><span>{paid?"Settled":"Proposed reward"}</span><strong>{amount(latest.reward_wei)}</strong></div><button onClick={()=>go("livejobs")}>View jobs →</button></div>:<p className="explore-empty">{data?"No recorded jobs":"Loading jobs…"}</p>}</section><Activity data={data} go={go}/></aside></div></section>;
}
const toolItems=[["intelligence","Intelligence","Policy evaluations, agent decisions and verified opportunities."],["economy","Economy","Confirmed settlements and agent accounting."],["vault","Agent Vault","Register agents, manage HYPE and configure spending policies."],["runtime","Agents","Configure runtime, permissions, inference and agent activity."]];
export function ToolsDirectory({go,preview=false}){return <section className="explore-page"><header className="explore-header"><div><h1>Agent tools</h1><p>All NEVOCOPS tools in one place.</p></div></header><div className="tools-list">{toolItems.map(([key,title,description],i)=><article className="tool-row" key={key}><span className="tool-icon">{["◈","▥","▣","◎"][i]}</span><div><h2>{title}</h2><p>{description}</p></div>{preview?<span className="explore-tag">Pilot only</span>:<button onClick={()=>go(key)}>Open →</button>}</article>)}</div>{preview&&<p className="explore-empty">These tools are currently available only in the restricted pilot.</p>}</section>;}
export function LegacyLeaderboard({data,go}){return <section className="nevo-module"><h1>Agent leaderboard</h1><p>Ranked by gross confirmed HYPE rewards, not profit. Includes internal pilot settlements.</p><Ranking data={data} go={go} all/></section>;}
