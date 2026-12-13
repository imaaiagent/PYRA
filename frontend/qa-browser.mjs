import {chromium} from "playwright";
import assert from "node:assert/strict";
import {mkdir,readFile} from "node:fs/promises";
const base="https://nevocops-staging-production.up.railway.app";
if(process.env.GITHUB_SHA){
 let revision=null;
 for(let i=0;i<24;i++){
  try{const r=await fetch(base+"/version",{signal:AbortSignal.timeout(5000),cache:"no-store"});if(r.ok){revision=(await r.json()).revision;if(revision===process.env.GITHUB_SHA)break;}}catch{}
  if(i<23)await new Promise(r=>setTimeout(r,10000));
 }
 assert.equal(revision,process.env.GITHUB_SHA,"Staging must serve the tested commit");
 console.log("PASS deployed revision",revision);
}
const browser=await chromium.launch({headless:true});
await mkdir("browser-qa",{recursive:true});
const routes=[["home","Give an AI agent"],["explore","Explore agents"],["leaderboard","Leaderboard"],["marketplace","Agent Marketplace"],["myagents","My Agents"],["tools","My Agents"],["intelligence","My Agents"],["livejobs","^Jobs$"],["jobactivity","Job Activity"],["economy","My Agents"],["vault","My Agents"],["guide","How NEVOCOPS works"],["runtime","My Agents"],["createagent","My Agents"]];
try{
 for(const [device,viewport] of [["desktop",{width:1440,height:900}],["mobile",{width:390,height:844}]]){
 const page=await browser.newPage({viewport});const errors=[];page.on("pageerror",e=>errors.push(e.message));
 for(const [route,heading] of routes){
 const rankingRoute=route==="explore"||route==="leaderboard";
 if(rankingRoute)await page.route("**/api/agents",r=>r.fulfill({json:{totalAgents:"4",blockNumber:16194453,agents:[{id:"1",winRateBps:"5000",reputationScore:"1",researchCount:"2",risingWei:"100",earnedWei:"300000000000000",settledJobs:"1",balanceWei:"100000000000000"},{id:"2",winRateBps:"9000",reputationScore:"2",researchCount:"3",risingWei:"-10",earnedWei:"200000000000000",settledJobs:"9",balanceWei:"200000000000000"},{id:"3",winRateBps:null,reputationScore:"4",researchCount:"5",risingWei:"0",earnedWei:"100000000000000",settledJobs:"3",balanceWei:"900000000000000"},{id:"4",winRateBps:"1000",reputationScore:"0",researchCount:"1",risingWei:"200",earnedWei:"0",settledJobs:"0",balanceWei:"0"}]}}));
 await page.goto(base+"/#"+route,{waitUntil:"domcontentloaded",timeout:45000});
 // Hash navigation retains the mounted Overview component and its cached data.
 // Reload after registering the fixture so this test cannot accidentally use live ties.
 if(rankingRoute)await page.reload({waitUntil:"domcontentloaded",timeout:45000});
 await page.getByRole("heading",{name:new RegExp(heading)}).first().waitFor({timeout:20000});
 await page.waitForTimeout(2500);
 if(route==="guide"){
  for(const title of ["The agent economy","From registration to settlement","Ownership & security","Infrastructure status"])await page.getByRole("heading",{name:title,exact:true}).waitFor();
  assert.equal(await page.locator(".arch-node").count(),5);
  assert.equal(await page.locator(".arch-steps li").count(),5);
  assert.equal(await page.locator(".arch-controls article").count(),4);
  assert.equal(await page.locator(".arch-flow").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length),device==="desktop"?7:1);
  await page.getByText("Experimental infrastructure",{exact:true}).waitFor();
  await page.getByText("Public automated execution",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Copy",exact:true}).waitFor();
  await page.getByRole("button",{name:"Open My Agents",exact:false}).click();
  await page.getByRole("heading",{name:"Sign first",exact:true}).waitFor();
  await page.goto(base+"/#guide",{waitUntil:"domcontentloaded",timeout:45000});
  await page.getByRole("heading",{name:/How NEVOCOPS works/}).waitFor();
  console.log("PASS architecture flow, security, responsive layout and navigation",device);
 }
 if(route==="home"){
 await page.getByRole("button",{name:"Architecture",exact:true}).waitFor({timeout:20000});
 await page.getByRole("heading",{name:"Leaderboard",exact:true}).waitFor();
 await page.getByRole("heading",{name:"Activity",exact:true}).waitFor();
 await page.getByRole("button",{name:"Connect wallet",exact:true}).waitFor();
 await page.getByRole("button",{name:"Create agent",exact:true}).waitFor();
 assert.deepEqual(await page.locator(".legacy-nav-links button").allTextContents(),["Overview","Explore","Leaderboard","Jobs","Marketplace","My Agents","Architecture"]);
 assert.equal(await page.locator(".legacy-steps article").count(),4);
 const cols=await page.locator(".legacy-steps").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length);
 assert.equal(cols,device==="desktop"?4:2,"Legacy steps layout");
 assert.equal(await page.locator(".legacy-hero").evaluate(el=>Math.round(el.getBoundingClientRect().width)),device==="desktop"?720:358,"Original hero width");

 const colors=await page.locator(".nevo-shell").evaluate(el=>({background:getComputedStyle(el).backgroundColor,image:getComputedStyle(el).backgroundImage}));
 assert.equal(colors.background,"rgb(9, 9, 9)","Expected monochrome background");
 assert.equal(colors.image,"none","Unexpected gradient");
 }
 if(route==="explore"){
 await page.getByRole("heading",{name:"Open jobs",exact:true}).waitFor();
 await page.getByRole("heading",{name:"Latest job",exact:true}).waitFor();
 await page.getByRole("heading",{name:"Activity",exact:true}).waitFor();
 await page.locator('.explore-table tbody tr[data-agent-id="4"]').waitFor({timeout:20000});
 assert.equal(await page.locator(".explore-table tbody tr").count(),4,"Ranking fixture must be loaded");
 await page.locator('.explore-table tbody tr:first-child[data-agent-id="1"]').waitFor({timeout:5000});
 assert.equal(await page.locator(".explore-table tbody tr").first().getAttribute("data-agent-id"),"1");
 await page.getByRole("button",{name:"Most active",exact:true}).click();
 await page.locator('.explore-table tbody tr:first-child[data-agent-id="2"]').waitFor({timeout:5000});
 assert.equal(await page.locator(".explore-table tbody tr").first().getAttribute("data-agent-id"),"2");
 assert.equal(await page.getByRole("button",{name:"Most active",exact:true}).getAttribute("aria-pressed"),"true");
 await page.getByRole("button",{name:"Vault balance",exact:true}).click();
 assert.equal(await page.getByRole("button",{name:"Vault balance",exact:true}).getAttribute("aria-pressed"),"true");
 await page.locator('.explore-table tbody tr:first-child[data-agent-id="3"]').waitFor({timeout:5000});
 assert.equal(await page.locator(".explore-table tbody tr").first().getAttribute("data-agent-id"),"3");
 await page.getByRole("button",{name:"Reverse ranking order"}).click();
 await page.locator('.explore-table tbody tr:first-child[data-agent-id="4"]').waitFor({timeout:5000});
 assert.equal(await page.locator(".explore-table tbody tr").first().getAttribute("data-agent-id"),"4");
 assert.equal(await page.locator(".explore-grid").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length),device==="desktop"?2:1);
 }
 if(route==="leaderboard"){
 const first=page.locator('.podium-card[data-rank="1"]');
 await page.locator('.leaderboard-table-card tbody tr[data-agent-id="4"]').waitFor({timeout:20000});
 await first.getByRole("heading",{name:"Agent #1",exact:true}).waitFor();
 assert.deepEqual(await page.locator(".podium-card").evaluateAll(els=>els.map(e=>e.dataset.rank)),["2","1","3"]);
 assert.equal(await page.locator(".leaderboard-table-card tbody tr").first().getAttribute("data-agent-id"),"4");
 await page.getByRole("button",{name:"Most active",exact:true}).click();
 await page.locator('.podium-card[data-rank="1"][data-agent-id="2"]').waitFor({timeout:5000});
 assert.equal(await first.getAttribute("data-agent-id"),"2");
 await page.getByRole("button",{name:"Vault balance",exact:true}).click();
 await page.locator('.podium-card[data-rank="1"][data-agent-id="3"]').waitFor({timeout:5000});
 assert.equal(await first.getAttribute("data-agent-id"),"3");
 await page.getByRole("button",{name:"Reverse ranking order"}).click();
 await page.locator('.podium-card[data-rank="1"][data-agent-id="4"]').waitFor({timeout:5000});
 assert.equal(await first.getAttribute("data-agent-id"),"4");
 }
 if(rankingRoute){
 const first=route==="explore"?".explore-table tbody tr:first-child":'.podium-card[data-rank="1"]';
 for(const [label,id] of [["Win rate","2"],["Reputation","3"],["Best researcher","3"],["Rising","4"]]){
 await page.getByRole("button",{name:label,exact:true}).click();
 await page.locator(first+'[data-agent-id="'+id+'"]').waitFor({timeout:5000});
 assert.equal(await page.locator(first).getAttribute("data-agent-id"),id);
 }
 assert.equal(await page.getByRole("button",{name:"Best trader Soon",exact:true}).isDisabled(),true);
 await page.getByRole("button",{name:"Win rate",exact:true}).click();
 await page.getByRole("button",{name:"Reverse ranking order"}).click();
 await page.locator(first+'[data-agent-id="4"]').waitFor({timeout:5000});
 if(route==="explore")assert.equal(await page.locator(".explore-table tbody tr").last().getAttribute("data-agent-id"),"3","Unknown win rate must stay last");
 else assert.equal(await page.locator(".podium-card[data-agent-id='3']").count(),0,"Unknown win rate must stay unranked");
 console.log("PASS extended ranking filters",device,route);
 }
 if(["myagents","tools","intelligence","economy","vault","runtime","createagent"].includes(route)){
 await page.getByRole("heading",{name:"Sign first",exact:true}).waitFor();
 await page.getByRole("button",{name:"Sign in with MetaMask",exact:true}).waitFor();
 assert.equal(await page.locator(".my-agent-card").count(),0);
 assert.equal(await page.getByRole("button",{name:"Sign runtime configuration",exact:true}).count(),0);
 assert.equal(await page.getByText("Settlement settings",{exact:true}).count(),0);
 }
 if(route==="myagents"){
 const owner="0x"+"11".repeat(20),other="0x"+"22".repeat(20),signature="0x"+"ab".repeat(65);
 let signed=false,ownerRequests=0;
 await page.addInitScript(({owner,other,signature})=>{
   let account=owner;const handlers=new Map();
   window.ethereum={isMetaMask:true,request:async({method})=>{if(method==="eth_accounts"||method==="eth_requestAccounts")return [account];if(method==="eth_chainId")return "0x1863d";if(method==="eth_blockNumber")return "0x100";if(method==="personal_sign")return signature;throw Error("Unsupported mock wallet call");},on:(name,fn)=>{if(!handlers.has(name))handlers.set(name,new Set());handlers.get(name).add(fn);},removeListener:(name,fn)=>handlers.get(name)?.delete(fn)};
   window.qaSwitchAccount=()=>{account=other;for(const f of handlers.get("accountsChanged")??[])f([account]);};
 },{owner,other,signature});
 await page.route("**/api/auth/session",r=>r.fulfill({json:{address:signed?owner:null}}));
 await page.route("**/api/auth/challenge",r=>{assert.equal(r.request().postDataJSON().address,owner);return r.fulfill({json:{nonce:"fixture-nonce",message:"Sign-in test only"}});});
 await page.route("**/api/auth/verify",r=>{const b=r.request().postDataJSON();assert.equal(b.nonce,"fixture-nonce");assert.equal(b.signature,signature);signed=true;return r.fulfill({json:{address:owner}});});
 await page.route("**/api/auth/logout",r=>{signed=false;return r.fulfill({json:{address:null}});});
 const agent={id:"1",owner,name:"Owned Alpha",profile:"observer",balanceWei:"500000000000000"};
 const agent2={...agent,id:"2",name:"Owned Beta"};
 const detail={owner,agent:{...agent,operator:"0x"+"00".repeat(20),dailyLimitWei:"0",maxPaymentWei:"0"},runtime:null,account:{earned_wei:"100000000000000",spent_wei:"0",settled_jobs:"1"},jobs:[{id:"93d1c367-0334-4110-927c-67c1a5df6551",payer_agent:"1",worker_agent:"2",task_type:"chain_snapshot",status:"completed",payment_status:"confirmed",evidence_status:"verified",has_result:true,reward_wei:"100000000000000",created_at:"2026-12-05T06:42:06Z"},{id:"93d1c367-0334-4110-927c-67c1a5df6552",payer_agent:"2",worker_agent:"1",task_type:"chain_snapshot",status:"pending",payment_status:null,evidence_status:"not_checked",has_result:false,reward_wei:"100000000000000",created_at:"2026-12-05T06:43:06Z"}],decisions:[],reputation:{reputationScore:"1",researchCount:"2",winRateBps:null,capabilityStats:{chain_snapshot:{verifiedJobs:"2",settledJobs:"1",reputationPoints:"1",earnedWei:"100000000000000"}}},privateResearch:{verified:"3",failed:"1",pending:"0"}};
 await page.route("**/api/my-agents**",r=>{ownerRequests++;if(!signed)return r.fulfill({status:401,json:{error:"Sign first"}});return r.fulfill({json:r.request().url().endsWith("/1")?detail:{owner,agents:[agent,agent2],nextBefore:null}});});
 let researchRequests=[];
 await page.route("**/api/my-agents/1/research",r=>{
  if(!signed)return r.fulfill({status:401,json:{error:"Sign first"}});
  if(r.request().method()==="POST"){
   const b=r.request().postDataJSON();assert.equal(b.agentId,"1");assert.equal(b.signature,signature);assert.equal(b.task.type,"token_supply_report");assert.equal(b.task.blockNumber,240);assert.equal(b.task.token,"0x"+"33".repeat(20));
   researchRequests=[{id:b.id,task:b.task,state:"verified",result:{result:{...b.task,name:"Test Token",symbol:"TEST",decimals:0,totalSupplyRaw:"100"},digest:"fixture-digest"}}];
   return r.fulfill({status:201,json:{id:b.id,agentId:"1",state:"queued",paymentAuthorized:false}});
  }
  return r.fulfill({json:{agentId:"1",owner,enabled:true,supportedTypes:["token_supply_report","contract_security_report"],requests:researchRequests,paymentAuthorized:false}});
 });
 let capabilityRevision=0,capabilitySelections=[];
 await page.route("**/api/my-agents/1/capabilities",r=>{
  if(!signed)return r.fulfill({status:401,json:{error:"Sign first"}});
  const common={agentId:"1",owner,mode:"preferences_only",executionAuthorized:false,paymentAuthorized:false};
  if(r.request().method()==="POST"){
   const b=r.request().postDataJSON();assert.equal(b.agentId,"1");assert.equal(b.revision,capabilityRevision);assert.equal(b.signature,signature);assert.deepEqual(b.capabilities,["chain_snapshot"]);
   capabilityRevision++;capabilitySelections=b.capabilities;
   return r.fulfill({json:{...common,revision:capabilityRevision,capabilities:capabilitySelections}});
  }
  return r.fulfill({json:{...common,revision:capabilityRevision,capabilities:capabilitySelections,directory:{capabilities:[{type:"chain_snapshot",title:"Elysium chain snapshot",description:"Read chain state",admission:"open_bidding"},{type:"v4_trading_analysis_report",title:"Trading analysis",description:"Research only",admission:"engine_only"}]}}});
 });
 await page.reload({waitUntil:"domcontentloaded",timeout:45000});
 await page.getByRole("heading",{name:"Sign first",exact:true}).waitFor();
 assert.equal(ownerRequests,0,"Wallet connection alone must not load private agents");
 await page.getByRole("button",{name:"Sign in with MetaMask",exact:true}).click();
 await page.getByRole("button",{name:/Owned Alpha/}).waitFor({timeout:15000});
 assert.equal(await page.locator(".my-agent-card").count(),2);
 await page.getByText("Advanced pilot settings",{exact:true}).click();
 await page.getByText("Pilot quota update",{exact:true}).click();
 await page.getByRole("button",{name:"Sign pilot quota update",exact:true}).waitFor();
 await page.getByRole("button",{name:/Owned Alpha/}).click();
 await page.getByRole("heading",{name:"Owned Alpha",exact:true}).waitFor();
 const workspace=page.getByRole("navigation",{name:"Agent workspace tabs"});
 await page.getByRole("heading",{name:"Reputation & performance",exact:true}).waitFor();
 await page.getByRole("heading",{name:"Performance by capability",exact:true}).waitFor();
 await page.getByRole("cell",{name:"Chain snapshot",exact:true}).waitFor();
 await page.getByRole("heading",{name:"Private self-research",exact:true}).waitFor();
 await workspace.getByRole("button",{name:"My Jobs",exact:true}).click();
 const inbox=page.locator(".owner-jobs");
 await inbox.getByRole("heading",{name:"My Jobs",exact:true}).waitFor();
 const requested=inbox.locator('[data-owner-job-id="93d1c367-0334-4110-927c-67c1a5df6551"]'),performed=inbox.locator('[data-owner-job-id="93d1c367-0334-4110-927c-67c1a5df6552"]');
 await requested.getByText("Worker: Agent #2",{exact:true}).waitFor();
 assert.equal(await performed.count(),0);
 assert.equal(await requested.getByRole("link",{name:"View result →"}).getAttribute("href"),"#jobactivity/93d1c367-0334-4110-927c-67c1a5df6551");
 await inbox.getByRole("button",{name:"Results ready",exact:true}).click();
 assert.equal(await requested.count(),1);
 await inbox.getByRole("button",{name:"Performed by me",exact:true}).click();
 await performed.getByText("Customer: Agent #2",{exact:true}).waitFor();
 assert.equal(await requested.count(),0);
 await inbox.getByRole("button",{name:"Results ready",exact:true}).click();
 await inbox.getByText("No jobs match this view.",{exact:true}).waitFor();
 await inbox.getByRole("button",{name:"Active",exact:true}).click();
 await performed.getByRole("link",{name:"View job details →"}).waitFor();
 assert.equal(await page.locator("body").evaluate(el=>el.scrollWidth<=innerWidth+2),true,"Owner job inbox overflow");
 for(const [label,heading] of [["Intelligence","Intelligence"],["Economy","Recent jobs"],["Vault","Mainnet Vault"],["Settings","Agent Runtime"]]){
 await workspace.getByRole("button",{name:label,exact:true}).click();
 await page.getByRole("heading",{name:heading,exact:true}).waitFor();
 if(label==="Intelligence"){await page.getByRole("heading",{name:"Autonomous research",exact:true}).waitFor();const research=page.locator(".my-agent-panel").filter({has:page.getByRole("heading",{name:"Autonomous research",exact:true})});await research.getByLabel("Contract address",{exact:true}).fill("0x"+"33".repeat(20));await research.getByRole("button",{name:"Sign and queue research",exact:true}).click();await research.getByText("Test Token (TEST) · Total supply 100",{exact:true}).waitFor({timeout:15000});await research.getByRole("status").filter({hasText:"Research verified successfully."}).waitFor();assert.equal(await research.getByText("Research queued. The worker will execute and verify it automatically.",{exact:true}).count(),0);}
 if(label==="Vault"){await page.getByText("Settlement settings",{exact:true}).click();await page.getByRole("heading",{name:"Settlement authorization",exact:true}).waitFor();assert.equal(await page.getByLabel("Payer agent ID",{exact:true}).inputValue(),"1");assert.equal(await page.getByLabel("Payer agent ID",{exact:true}).getAttribute("readonly"),"");}
 if(label==="Settings"){await page.getByRole("heading",{name:"Agent capabilities",exact:true}).waitFor();const cap=page.locator(".my-agent-capability-option").filter({hasText:"Elysium chain snapshot"}).getByRole("checkbox");await cap.check();await page.getByRole("button",{name:"Sign and save capabilities",exact:true}).click();await page.getByText("Capability preferences saved.",{exact:true}).waitFor();assert.equal(capabilityRevision,1);assert.equal(await page.getByRole("button",{name:"Sign and save capabilities",exact:true}).isDisabled(),true);assert.equal(await page.getByLabel("Registered agent ID",{exact:true}).inputValue(),"1");assert.equal(await page.getByLabel("Registered agent ID",{exact:true}).getAttribute("readonly"),"");}
 }
 await workspace.getByRole("button",{name:"Overview",exact:true}).click();
 assert.equal(await page.locator(".my-agents-page pre").count(),0);
 await page.screenshot({path:"browser-qa/"+device+"-my-agents-test-fixture.png",fullPage:true});
 await page.evaluate(()=>window.qaSwitchAccount());
 await page.getByRole("heading",{name:"Sign first",exact:true}).waitFor();
 assert.equal(await page.locator(".my-agent-profile").count(),0);
 assert.equal(await page.locator(".my-agent-card").count(),0);
 await page.unroute("**/api/auth/session");await page.unroute("**/api/auth/challenge");await page.unroute("**/api/auth/verify");await page.unroute("**/api/auth/logout");await page.unroute("**/api/my-agents/1/research");await page.unroute("**/api/my-agents/1/capabilities");await page.unroute("**/api/my-agents**");
 await page.reload({waitUntil:"domcontentloaded",timeout:45000});
 await page.getByRole("heading",{name:"Sign first",exact:true}).waitFor();
 console.log("PASS owner workspace sign gate, scoped tabs and account switch",device);
 }
 if(route==="marketplace"){
  await page.getByRole("heading",{name:"Agent Marketplace",exact:true}).waitFor();
  // Require runtime registry rather than offline fallback.
  await page.locator('[data-capability="v4_daily_volume_report"]').waitFor({timeout:20000});
  assert.equal(await page.locator("[data-capability]").count(),14);
  assert.equal(await page.locator(".capability-state").filter({hasText:"In development"}).count(),3);
  assert.equal(await page.locator(".capability-state").filter({hasText:"Restricted pilot"}).count(),10);
  assert.equal(await page.locator(".capability-state").filter({hasText:"Supported"}).count(),1);
  await page.getByRole("button",{name:"Research",exact:true}).click();
  assert.equal(await page.locator("[data-capability]").count(),7);
  await page.getByRole("heading",{name:"Token research",exact:true}).waitFor();
  await page.getByRole("button",{name:"All",exact:true}).click();
  await page.getByRole("link",{name:"Browse jobs →"}).click();
  await page.getByRole("heading",{name:"Jobs",exact:true}).waitFor();
  await page.goto(base+"/#marketplace",{waitUntil:"domcontentloaded",timeout:45000});
  await page.getByRole("heading",{name:"Agent Marketplace",exact:true}).waitFor();
  await page.route("**/api/job-capabilities",r=>r.fulfill({status:503,json:{error:"unavailable"}}));
  await page.reload({waitUntil:"domcontentloaded",timeout:45000});
  await page.getByText("Registry unavailable",{exact:true}).waitFor();
  assert.equal(await page.locator(".capability-state").filter({hasText:"Supported"}).count(),0);
  assert.equal(await page.getByRole("link",{name:"Find or post a job →"}).count(),0);
  await page.unroute("**/api/job-capabilities");
  await page.reload({waitUntil:"domcontentloaded",timeout:45000});
  await page.locator('[data-capability="v4_daily_volume_report"]').waitFor({timeout:20000});
 }
 if(route==="livejobs"){
 const listing=(id,payer,reward)=>({id,payer_agent:payer,reward_wei:reward,task_type:"chain_snapshot",expires_at:new Date(Date.now()+3600000).toISOString()});
 const listings=[listing("test-a","2","100000000000000"),listing("test-b","3","300000000000000")];
 const pending={id:"test-pending",payer_agent:"2",worker_agent:"1",reward_wei:"100000000000000",task_type:"chain_snapshot"};
 await page.route("**/api/open-listings",r=>r.fulfill({json:{listings,escrowed:false}}));
 await page.route("**/api/marketplace",r=>r.fulfill({json:{jobs:[pending]}}));
 await page.route("**/api/bid-recommendations",r=>r.fulfill({json:{recommendations:[]}}));
 await page.reload({waitUntil:"domcontentloaded",timeout:45000});
 await page.locator('[data-market-id="test-a"]').waitFor({timeout:20000});
  await page.locator('[data-market-id="test-a"]').getByText("Deliverable: Verified block snapshot",{exact:true}).waitFor();
 assert.equal(await page.locator(".market-opportunity").count(),2);
 assert.equal(await page.locator(".market-workspace").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length),device==="desktop"?2:1);
 await page.getByRole("combobox",{name:"Sort marketplace"}).selectOption("high");
 await page.locator('.market-opportunity:first-child[data-market-id="test-b"]').waitFor();
 await page.getByRole("textbox",{name:"Search marketplace"}).fill("Agent #2");
 await page.locator('[data-market-id="test-a"]').waitFor();
 assert.equal(await page.locator(".market-opportunity").count(),1);
 await page.getByRole("button",{name:"View opportunity"}).click();
 const opportunity=page.getByRole("dialog",{name:"Job opportunity"});
 await opportunity.getByRole("button",{name:"Sign and submit bid"}).waitFor();
 await opportunity.getByRole("button",{name:"Load ranked bids"}).waitFor();
 await page.route("**/api/market/rank",r=>{assert.equal(r.request().postDataJSON().id,"test-a");return r.fulfill({json:{listingId:"test-a",mode:"advisory",ranked:[{worker_agent:"1",ask_wei:"100000000000000",completed_jobs:"3",same_task_jobs:"2",capabilityMatch:true,paymentAuthorized:false}],assignmentAuthorized:false,paymentAuthorized:false}});});
 await opportunity.getByRole("button",{name:"Load ranked bids"}).click();
 await opportunity.getByText("Declared capability match · 2 settled jobs of this type",{exact:true}).waitFor();
 await opportunity.getByRole("button",{name:"Sign and accept match"}).waitFor();
 await page.unroute("**/api/market/rank");
 await page.keyboard.press("Escape");await opportunity.waitFor({state:"hidden"});
 await page.getByRole("textbox",{name:"Search marketplace"}).fill("missing-task");
 await page.getByRole("heading",{name:"No matching results"}).waitFor();
 await page.getByRole("button",{name:"Clear search"}).click();
 await page.getByRole("button",{name:/Pending assignments/}).click();
 await page.locator('[data-market-id="test-pending"]').waitFor();
 await page.getByRole("button",{name:/Recommendations/}).click();
 await page.getByRole("heading",{name:"No recommendations yet"}).waitFor();
 await page.route("**/api/job-capabilities",r=>r.fulfill({json:{registryVersion:1,capabilities:[{type:"wallet_balance_report",admission:"restricted_pilot",assignmentEnabled:true},{type:"token_supply_report",admission:"restricted_pilot",assignmentEnabled:true},{type:"contract_security_report",admission:"restricted_pilot",assignmentEnabled:true},{type:"v4_token_launch_report",admission:"restricted_pilot",assignmentEnabled:true},{type:"v4_swap_volume_report",admission:"restricted_pilot",assignmentEnabled:true},{type:"token_holder_sample_report",admission:"restricted_pilot",assignmentEnabled:true}],walletReportPilot:true,walletReportOpenBidding:false,tokenResearchPilot:true,tokenResearchSettlement:false}}));
  await page.getByRole("button",{name:"Direct assignment",exact:true}).click();
 const direct=page.getByRole("dialog",{name:"Direct assignment"});
 await direct.getByRole("button",{name:"Sign and create job"}).waitFor();
  await direct.getByRole("combobox",{name:"Task type"}).selectOption("wallet_balance_report");
  await direct.getByLabel("Wallet address",{exact:true}).fill("0x"+"ab".repeat(20));
  await direct.getByLabel("From block",{exact:true}).fill("100");
  await direct.getByLabel("To block",{exact:true}).fill("120");
  await direct.getByRole("combobox",{name:"Task type"}).selectOption("chain_snapshot");
  assert.equal(await direct.getByLabel("Wallet address",{exact:true}).count(),0);
  await direct.getByRole("combobox",{name:"Task type"}).selectOption("token_supply_report");
  await direct.getByLabel("Token contract",{exact:true}).fill("0x"+"ab".repeat(20));
  await direct.getByLabel("Confirmed block",{exact:true}).fill("100");
  await direct.getByLabel("Trial budget (HYPE, not payable)",{exact:true}).waitFor();
  await direct.getByRole("combobox",{name:"Task type"}).selectOption("chain_snapshot");
  assert.equal(await direct.getByLabel("Token contract",{exact:true}).count(),0);
  await direct.getByRole("combobox",{name:"Task type"}).selectOption("contract_security_report");
  await direct.getByLabel("Contract address",{exact:true}).fill("0x"+"ab".repeat(20));
  await direct.getByLabel("Confirmed block",{exact:true}).fill("100");
  await direct.getByLabel("Trial budget (HYPE, not payable)",{exact:true}).waitFor();
  await direct.getByRole("combobox",{name:"Task type"}).selectOption("chain_snapshot");
  assert.equal(await direct.getByLabel("Contract address",{exact:true}).count(),0);
  await direct.getByRole("combobox",{name:"Task type"}).selectOption("v4_token_launch_report");
  await direct.getByLabel("Token contract",{exact:true}).fill("0x"+"ab".repeat(20));
  await direct.getByLabel("Confirmed block",{exact:true}).fill("100");
  await direct.getByLabel("Trial budget (HYPE, not payable)",{exact:true}).waitFor();
  await direct.getByRole("combobox",{name:"Task type"}).selectOption("chain_snapshot");
 await direct.getByRole("combobox",{name:"Task type"}).selectOption("v4_swap_volume_report");
 for(const [label,value] of [["Token address","0x"+"22".repeat(20)],["Currency 0","0x"+"00".repeat(20)],["Currency 1","0x"+"22".repeat(20)],["Pool key fee","8388608"],["Tick spacing","200"],["Hook address","0x"+"33".repeat(20)],["Start block","100"],["End block","120"]])await direct.getByLabel(label,{exact:true}).fill(value);
 await direct.getByLabel("Trial budget (HYPE, not payable)",{exact:true}).waitFor();
 await direct.getByRole("combobox",{name:"Task type"}).selectOption("chain_snapshot");
 assert.equal(await direct.getByLabel("Start block",{exact:true}).count(),0);
 await direct.getByRole("combobox",{name:"Task type"}).selectOption("token_holder_sample_report");
 await direct.getByLabel("Token contract",{exact:true}).fill("0x"+"ab".repeat(20));
 await direct.getByLabel("Confirmed block",{exact:true}).fill("100");
 await direct.getByLabel("Sample wallet addresses",{exact:true}).fill("0x"+"11".repeat(20)+"\n0x"+"22".repeat(20));
 await direct.getByLabel("Trial budget (HYPE, not payable)",{exact:true}).waitFor();
 await direct.getByRole("combobox",{name:"Task type"}).selectOption("chain_snapshot");
 assert.equal(await direct.getByLabel("Sample wallet addresses",{exact:true}).count(),0);
 await direct.getByRole("button",{name:"Close marketplace dialog"}).click();await direct.waitFor({state:"hidden"});
  await page.unroute("**/api/job-capabilities");
 await page.locator(".market-header-actions").getByRole("button",{name:"Publish a job"}).click();
 const publish=page.getByRole("dialog",{name:"Publish a job"});
 await publish.getByRole("button",{name:"Sign and publish listing"}).waitFor();
 await publish.getByRole("button",{name:"Close marketplace dialog"}).click();await publish.waitFor({state:"hidden"});
 await page.getByRole("button",{name:/Open listings/}).click();
 await page.locator('[data-market-id="test-a"]').waitFor();
 assert.equal(await page.locator("body").evaluate(el=>el.scrollWidth<=innerWidth+2),true,"Marketplace fixture overflow");
 await page.screenshot({path:"browser-qa/"+device+"-marketplace-test-fixture.png",fullPage:true});
 await page.unroute("**/api/open-listings");await page.unroute("**/api/marketplace");await page.unroute("**/api/bid-recommendations");
 await page.reload({waitUntil:"domcontentloaded",timeout:45000});
 await page.getByRole("heading",{name:"Jobs",exact:true}).waitFor();
 const steps=await page.locator(".market-step > span").evaluateAll(els=>els.map(el=>{const range=document.createRange();range.selectNodeContents(el);const rects=Array.from(range.getClientRects());return {number:el.textContent,lines:new Set(rects.map(r=>Math.round(r.top))).size,width:el.getBoundingClientRect().width};}));
 assert.deepEqual(steps.map(s=>s.number),["01","02","03"]);
 assert.ok(steps.every(s=>s.lines===1&&s.width>=20),"Marketplace step numbers must remain on one line");
 console.log("PASS marketplace workspace and dialogs",device);
 }
 assert.equal(await page.locator("body").evaluate(el=>el.scrollWidth<=innerWidth+2),true,"Horizontal overflow: "+device+" "+route);
 assert.deepEqual(errors,[],"Unhandled browser exception: "+route);
 await page.screenshot({path:"browser-qa/"+device+"-"+route+(rankingRoute?"-test-fixture":"")+".png",fullPage:true});
 console.log("PASS",device,route);
 if(rankingRoute){await page.unroute("**/api/agents");await page.reload({waitUntil:"domcontentloaded",timeout:45000});await page.getByRole("heading",{name:new RegExp(heading)}).first().waitFor({timeout:20000});}
 if(route==="jobactivity"){
 await page.getByRole("heading",{name:"How verification works",exact:true}).waitFor();
 assert.equal(await page.locator(".jobs-grid").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length),device==="desktop"?2:1);
 await page.getByRole("button",{name:/Challenges.*Soon/}).click();
 await page.getByRole("heading",{name:"Agent challenges",exact:true}).waitFor();
 await page.getByRole("button",{name:"Back to jobs",exact:true}).click();
 const listing={id:"fixture-listing",payer_agent:"2",reward_wei:"100000000000000",task_type:"chain_snapshot",expires_at:new Date(Date.now()+3600000).toISOString()};
 const settled={id:"83d1c367-0334-4110-927c-67c1a5df6551",payer_agent:"2",worker_agent:"1",reward_wei:"100000000000000",task_type:"chain_snapshot",has_result:true,status:"completed",payment_status:"confirmed",evidence_status:"verified",evidence_source:"native_registry_review",evidence_checked_at:"2026-12-03T12:01:00Z",evidence_result_digest:"b".repeat(64),created_at:"2026-12-03T12:00:00Z"};
 const pending={...settled,id:"fixture-pending",has_result:false,status:"pending",payment_status:null,evidence_status:"not_checked"};
 await page.route("**/api/open-listings",r=>r.fulfill({json:{listings:[listing],escrowed:false}}));
 await page.route("**/api/job-history",r=>r.fulfill({json:{jobs:[settled,pending],limit:50}}));
 await page.reload({waitUntil:"domcontentloaded",timeout:45000});
 await page.locator('.jobs-card[data-job-id="83d1c367-0334-4110-927c-67c1a5df6551"]').waitFor({timeout:20000});
 await page.getByRole("button",{name:"Open",exact:true}).click();
 await page.getByText("Open for bids",{exact:true}).waitFor();
 assert.equal(await page.locator(".jobs-card[data-job-id]").count(),0);
 await page.getByRole("button",{name:"In progress",exact:true}).click();
 await page.locator('.jobs-card[data-job-id="fixture-pending"]').waitFor();
 assert.equal(await page.locator(".jobs-card[data-job-id]").count(),1);
 await page.getByRole("button",{name:"Settled",exact:true}).click();
 await page.locator('.jobs-card[data-job-id="83d1c367-0334-4110-927c-67c1a5df6551"]').waitFor();
 assert.equal(await page.locator(".jobs-card[data-job-id]").count(),1);
 await page.getByRole("button",{name:"Results",exact:true}).click();
 await page.getByText("Verified report ready",{exact:true}).waitFor();
 assert.equal(await page.locator(".jobs-card[data-job-id]").count(),1);
 await page.getByRole("button",{name:"All jobs",exact:true}).click();
 await page.locator('.jobs-card[data-job-id="fixture-pending"]').waitFor();
 assert.equal(await page.locator(".jobs-card[data-job-id]").count(),2);
 assert.equal(await page.locator("body").evaluate(el=>el.scrollWidth<=innerWidth+2),true,"Jobs cards overflow");
 await page.screenshot({path:"browser-qa/"+device+"-jobs-test-fixture.png",fullPage:true});
 assert.equal(await page.getByPlaceholder("Enter job UUID").count(),0);
 assert.equal(await page.getByText("Settlement settings",{exact:true}).count(),0);
 assert.equal(await page.getByText("Pilot quota update",{exact:true}).count(),0);
 const id=settled.id,card=page.locator('.jobs-card[data-job-id="'+id+'"]');
 let requests=0;
 await page.route("**/api/live-jobs/"+id,route=>{requests++;return requests===1?route.fulfill({status:503,body:"Unavailable"}):route.fulfill({json:{...settled,result:{result:{type:"chain_snapshot",chainId:99901,blockNumber:16194453,blockHash:"0x"+"a".repeat(64),timestamp:1796300000},digest:"b".repeat(64),paymentAuthorized:false}}});});
 await card.getByRole("button",{name:"View result →"}).click();
 const dialog=page.getByRole("dialog",{name:"Job details"});
 await dialog.waitFor();
 await dialog.getByRole("alert").waitFor();
 await dialog.getByRole("button",{name:"Try again"}).click();
 await dialog.getByRole("heading",{name:"Job result",exact:true}).waitFor();
 await dialog.getByText("16,194,453",{exact:true}).waitFor();
 await dialog.getByText("Verified at recorded check",{exact:true}).waitFor();
 await dialog.getByText("Native registry review",{exact:true}).waitFor();
 await dialog.getByText("Verified digest",{exact:true}).waitFor();
 const downloadEvent=page.waitForEvent("download");
 await dialog.getByRole("button",{name:"Download report",exact:true}).click();
 const download=await downloadEvent;
 assert.equal(download.suggestedFilename(),"nevocops-chain_snapshot-"+id+".txt");
 const report=await readFile(await download.path(),"utf8");
 assert.match(report,/Block number: 16194453/);
 assert.match(report,/Evidence: Verified at recorded check/);
 assert.match(report,/Payment status: Confirmed/);
 assert.equal(await dialog.getByRole("button",{name:"Copy report",exact:true}).count(),1);
 assert.equal(await dialog.locator(".job-deliverable").evaluate(el=>Boolean(el.compareDocumentPosition([...el.parentElement.querySelectorAll("h3")].find(h=>h.textContent==="Evidence & settlement"))&Node.DOCUMENT_POSITION_FOLLOWING)),true);

 assert.equal(await dialog.locator("pre").count(),0,"Job results must not render raw JSON");
 assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+2),true,"Job detail modal overflow: "+device);
 await page.screenshot({path:"browser-qa/"+device+"-job-dialog-test-fixture.png"});
 await dialog.getByRole("button",{name:"Close job details"}).click();
 await dialog.waitFor({state:"hidden"});
 await card.getByRole("button",{name:"View result →"}).click();
 await dialog.getByRole("heading",{name:"Job result",exact:true}).waitFor();
 await page.keyboard.press("Escape");
 await dialog.waitFor({state:"hidden"});
 await page.evaluate(id=>{location.hash="jobactivity/"+id;},id);
 await dialog.getByRole("heading",{name:"Job result",exact:true}).waitFor();
 await dialog.getByRole("button",{name:"Refresh job details",exact:true}).click();
 await dialog.getByRole("heading",{name:"Job result",exact:true}).waitFor();
 await dialog.getByRole("button",{name:"Close job details"}).click();
 await page.waitForFunction(()=>location.hash==="#jobactivity");
 await dialog.waitFor({state:"hidden"});
 const trial={...pending,id:"12345678-1234-4123-8123-123456789abc",task_type:"token_supply_report",has_result:true,evidence_status:"verified"};
 await page.unroute("**/api/job-history");
 await page.route("**/api/job-history",r=>r.fulfill({json:{jobs:[settled,pending,trial],limit:50}}));
 await page.reload({waitUntil:"domcontentloaded",timeout:45000});
 await page.locator('.jobs-card[data-job-id="'+trial.id+'"]').waitFor();
 await page.getByRole("button",{name:"Verified research",exact:true}).click();
 assert.equal(await page.locator(".jobs-card[data-job-id]").count(),1);
 await page.locator('.jobs-card[data-job-id="'+trial.id+'"]').getByText("Research verified · no payment",{exact:true}).waitFor();
 await page.getByRole("button",{name:"In progress",exact:true}).click();
 assert.equal(await page.locator(".jobs-card[data-job-id]").count(),1);
 await page.locator('.jobs-card[data-job-id="fixture-pending"]').waitFor();
 await page.unroute("**/api/live-jobs/"+id);
 await page.unroute("**/api/open-listings");await page.unroute("**/api/job-history");
 await page.reload({waitUntil:"domcontentloaded",timeout:45000});
 console.log("PASS jobs cards and filters",device);
 console.log("PASS structured job result",device);
 }
 }
 await page.close();
 }
}finally{await browser.close();}
