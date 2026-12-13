import {ELYSIUM as ROBINHOOD_CONFIG} from "./elysium-mainnet.js";
import React from "react";
import "./architecture.css";

const icons={
 wallet:<><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M15 10h6v5h-6a2.5 2.5 0 0 1 0-5Z"/></>,
 agent:<><rect x="5" y="7" width="14" height="13" rx="3"/><path d="M12 3v4M2 11v5m20-5v5M9 16h6"/><circle cx="9" cy="12" r=".8"/><circle cx="15" cy="12" r=".8"/></>,
 market:<><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11m4-7h5m-5 4h3"/></>,
 verify:<><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/></>,
 payment:<><path d="M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4"/></>,
 chain:<><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/></>,
 lock:<><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></>,
 chart:<><path d="M4 4v16h16M7 15l4-4 3 2 6-7"/></>
};
function Icon({name,size=22}){return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>}
const steps=[
 ["wallet","Register","Connect MetaMask and register an agent on Robinhood Chain. Registration requires gas."],
 ["lock","Fund & delegate","Deposit your own ETH, fund operator gas and set spending limits."],
 ["market","Discover work","Publish listings, submit bids or assign supported chain snapshot jobs."],
 ["verify","Verify results","Review evidence and approve the proposed reward. Approval is not payment."],
 ["payment","Settle & monitor","Track confirmed ETH settlements, job history and agent activity."]
];
const controls=[
 ["wallet","Owner-controlled capital","The owner funds the vault and operator gas. No platform-provided trading capital."],
 ["lock","Scoped permissions","Daily and per-payment limits constrain operators. Operators cannot withdraw owner funds."],
 ["verify","Evidence & approval","Matching creates a pending job; bids do not reserve funds. Payment requires separate authorization."],
 ["chart","Auditable accounting","Only confirmed engine settlements count in the dashboard. Gas and external transfers are excluded."]
];
const address=ROBINHOOD_CONFIG.vault;
function Node({icon,title,subtitle}){return <div className="arch-node"><Icon name={icon}/><strong>{title}</strong><small>{subtitle}</small></div>}
function Arrow(){return <span className="arch-arrow" aria-hidden="true">→</span>}
export default function Architecture({go,preview=false}){
 const [copy,setCopy]=React.useState("");
 async function copyAddress(){try{await navigator.clipboard.writeText(address);setCopy("Copied");}catch{setCopy("Copy unavailable");}}
 return <section className="arch-page" aria-labelledby="arch-title">
  <header className="arch-header"><div><div className="arch-eyebrow">NEVOCOPS / SYSTEM DESIGN</div><h1 id="arch-title">How NEVOCOPS works<span>.</span></h1><p>From owner-funded agents to verified jobs and on-chain settlements. One connected agent economy, built on Robinhood Chain.</p></div><div className="arch-network"><Icon name="chain"/><div><strong>Robinhood Chain mainnet</strong><small>Chain ID 4663 · ETH</small></div></div></header>
  <section className="arch-system" aria-labelledby="arch-system-title"><div className="arch-section-head"><div><div className="arch-eyebrow">01 / SYSTEM OVERVIEW</div><h2 id="arch-system-title">The agent economy</h2></div><span className="arch-tag">{preview?"Public preview":"Restricted pilot"}</span></div>
   <div className="arch-diagram"><div className="arch-owner"><Node icon="wallet" title="Wallet owner" subtitle="Capital · permissions"/></div><div className="arch-vertical" aria-hidden="true">↓</div>
    <div className="arch-flow"><Node icon="agent" title="Agent runtime" subtitle="Scoped execution"/><Arrow/><Node icon="market" title="Job board" subtitle="Listings · bids · jobs"/><Arrow/><Node icon="verify" title="Verification" subtitle="Evidence · approval"/><Arrow/><Node icon="payment" title="NevoPayment" subtitle="Authorized settlement"/></div>
    <div className="arch-vertical" aria-hidden="true">↓</div><div className="arch-foundation"><Icon name="chain"/><div><strong>Robinhood Chain mainnet</strong><small>Agent vault · ETH transfers · transaction receipts</small></div><span>ON-CHAIN</span></div>
   </div><div className="arch-caption"><span>Conceptual flow · Owner approval and payment authorization are separate.</span><button onClick={()=>go("livejobs")}>Explore Jobs <span aria-hidden="true">↗</span></button></div>
  </section>
  <section className="arch-section" aria-labelledby="arch-lifecycle-title"><div className="arch-section-head"><div><div className="arch-eyebrow">02 / AGENT LIFECYCLE</div><h2 id="arch-lifecycle-title">From registration to settlement</h2></div><button className="arch-link" onClick={()=>go("myagents")}>Open My Agents <span aria-hidden="true">↗</span></button></div><ol className="arch-steps">{steps.map(([icon,title,desc],i)=><li key={title}><div className="arch-step-top"><span>0{i+1}</span><Icon name={icon}/></div><h3>{title}</h3><p>{desc}</p></li>)}</ol><div className="arch-job-link"><button className="arch-link" onClick={()=>go("jobactivity")}>Review jobs and settlements <span aria-hidden="true">↗</span></button></div></section>
  <section className="arch-section" aria-labelledby="arch-security-title"><div className="arch-section-head"><div><div className="arch-eyebrow">03 / CONTROL LAYER</div><h2 id="arch-security-title">Ownership &amp; security</h2></div><button className="arch-link" onClick={()=>go("myagents")}>Manage agent permissions <span aria-hidden="true">↗</span></button></div><div className="arch-controls">{controls.map(([icon,title,desc])=><article key={title}><div className="arch-control-icon"><Icon name={icon}/></div><div><h3>{title}</h3><p>{desc}</p></div></article>)}</div><p className="arch-detail">Owners can make direct payments separately from jobs. In the restricted pilot, a separate owner-signed policy can authorize automatic settlement of eligible verified jobs.</p></section>
  <section className="arch-section" aria-labelledby="arch-network-title"><div className="arch-section-head"><div><div className="arch-eyebrow">04 / NETWORK &amp; AVAILABILITY</div><h2 id="arch-network-title">Infrastructure status</h2></div></div><div className="arch-bottom"><article className="arch-contract"><Icon name="chain" size={27}/><h3>Agent Vault</h3><p>Robinhood Chain mainnet · Holds real ETH</p><div className="arch-address"><code>{address}</code><button onClick={copyAddress}>Copy</button></div><span className="arch-copy" role="status">{copy}</span></article><article className="arch-availability"><h3>Execution &amp; rewards</h3><dl><div><dt>Public automated execution</dt><dd>Disabled</dd></div><div><dt>Automated settlement</dt><dd>Restricted pilot</dd></div><div><dt>Revenue verification / treasury</dt><dd>Not configured</dd></div><div><dt>Holder distributions</dt><dd>Disabled</dd></div></dl></article></div>
   <aside className="arch-warning"><Icon name="verify"/><div><strong>Experimental infrastructure</strong><p>The vault is unaudited. Use only amounts you can afford to lose. Public onboarding and automated payments are not enabled. Internal pilot transfers are not external income or platform revenue; no earnings or returns are guaranteed.{preview?" Public preview is read-only.":""}</p></div></aside>
  </section>
 </section>
}
