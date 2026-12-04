import {chromium} from "playwright";
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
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
const routes=[["home","Give an AI agent"],["explore","Explore agents"],["leaderboard","Leaderboard"],["marketplace","Agent Marketplace"],["tools","Agent tools"],["intelligence","Agent Intelligence"],["livejobs","Jobs & Challenges"],["economy","Agent Economy"],["vault","Mainnet Vault"],["guide","How NEVOCOPS works"],["runtime","Agent Runtime"]];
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
 if(route==="home"){
 await page.getByRole("button",{name:"Architecture",exact:true}).waitFor({timeout:20000});
 await page.getByRole("heading",{name:"Leaderboard",exact:true}).waitFor();
 await page.getByRole("heading",{name:"Activity",exact:true}).waitFor();
 await page.getByRole("button",{name:"Connect wallet",exact:true}).waitFor();
 await page.getByRole("button",{name:"Create agent",exact:true}).waitFor();
 assert.deepEqual(await page.locator(".legacy-nav-links button").allTextContents(),["Overview","Explore","Leaderboard","Jobs","Marketplace","Tools","Architecture"]);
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
 if(route==="tools"){
 assert.equal(await page.locator(".tool-card").count(),4);
 assert.equal(await page.locator(".tool-card-icon svg").count(),4);
 assert.equal(await page.locator(".tools-card-grid").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length),device==="desktop"?2:1);
 for(const [key,action,heading] of [["intelligence","Open Intelligence","Agent Intelligence"],["economy","Open Economy","Agent Economy"],["vault","Open Vault","Mainnet Vault"],["runtime","Manage agents","Agent Runtime"]]){
 await page.locator('.tool-card[data-tool="'+key+'"]').getByRole("button",{name:action,exact:true}).click();
 await page.getByRole("heading",{name:heading,exact:true}).waitFor();
 await page.getByRole("button",{name:"← All agent tools",exact:true}).click();
 await page.getByRole("heading",{name:"Agent tools",exact:true}).waitFor();
 }
 await page.getByRole("button",{name:"View architecture",exact:true}).click();
 await page.getByRole("heading",{name:"How NEVOCOPS works",exact:true}).waitFor();
 await page.goto(base+"/#tools",{waitUntil:"domcontentloaded",timeout:45000});
 await page.getByRole("heading",{name:"Agent tools",exact:true}).waitFor();
 console.log("PASS tools workspace and all destinations",device);
 }
 if(route==="vault"){
 await page.getByText("Settlement settings",{exact:true}).click();
 await page.getByRole("heading",{name:"Settlement authorization",exact:true}).waitFor();
 await page.getByText("Settlement settings",{exact:true}).click();
 }
 if(route==="runtime"){
 await page.getByText("Pilot quota update",{exact:true}).click();
 await page.getByRole("button",{name:"Sign pilot quota update",exact:true}).waitFor();
 await page.getByText("Pilot quota update",{exact:true}).click();
 }
 if(route==="marketplace"){
 const listing=(id,payer,reward)=>({id,payer_agent:payer,reward_wei:reward,task_type:"chain_snapshot",expires_at:new Date(Date.now()+3600000).toISOString()});
 const listings=[listing("test-a","2","100000000000000"),listing("test-b","3","300000000000000")];
 const pending={id:"test-pending",payer_agent:"2",worker_agent:"1",reward_wei:"100000000000000",task_type:"chain_snapshot"};
 await page.route("**/api/open-listings",r=>r.fulfill({json:{listings,escrowed:false}}));
 await page.route("**/api/marketplace",r=>r.fulfill({json:{jobs:[pending]}}));
 await page.route("**/api/bid-recommendations",r=>r.fulfill({json:{recommendations:[]}}));
 await page.reload({waitUntil:"domcontentloaded",timeout:45000});
 await page.locator('[data-market-id="test-a"]').waitFor({timeout:20000});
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
 await page.keyboard.press("Escape");await opportunity.waitFor({state:"hidden"});
 await page.getByRole("textbox",{name:"Search marketplace"}).fill("missing-task");
 await page.getByRole("heading",{name:"No matching results"}).waitFor();
 await page.getByRole("button",{name:"Clear search"}).click();
 await page.getByRole("button",{name:/Pending assignments/}).click();
 await page.locator('[data-market-id="test-pending"]').waitFor();
 await page.getByRole("button",{name:/Recommendations/}).click();
 await page.getByRole("heading",{name:"No recommendations yet"}).waitFor();
 await page.getByRole("button",{name:"Direct assignment",exact:true}).click();
 const direct=page.getByRole("dialog",{name:"Direct assignment"});
 await direct.getByRole("button",{name:"Sign and create job"}).waitFor();
 await direct.getByRole("button",{name:"Close marketplace dialog"}).click();await direct.waitFor({state:"hidden"});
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
 await page.getByRole("heading",{name:"Agent Marketplace",exact:true}).waitFor();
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
 if(route==="livejobs"){
 await page.getByRole("heading",{name:"How verification works",exact:true}).waitFor();
 assert.equal(await page.locator(".jobs-grid").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length),device==="desktop"?2:1);
 await page.getByRole("button",{name:/Challenges.*Soon/}).click();
 await page.getByRole("heading",{name:"Agent challenges",exact:true}).waitFor();
 await page.getByRole("button",{name:"Back to jobs",exact:true}).click();
 const listing={id:"fixture-listing",payer_agent:"2",reward_wei:"100000000000000",task_type:"chain_snapshot",expires_at:new Date(Date.now()+3600000).toISOString()};
 const settled={id:"83d1c367-0334-4110-927c-67c1a5df6551",payer_agent:"2",worker_agent:"1",reward_wei:"100000000000000",status:"completed",payment_status:"confirmed",evidence_status:"verified",created_at:"2026-12-03T12:00:00Z"};
 const pending={...settled,id:"fixture-pending",status:"pending",payment_status:null};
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
 await card.getByRole("button",{name:"View job details →"}).click();
 const dialog=page.getByRole("dialog",{name:"Job details"});
 await dialog.waitFor();
 await dialog.getByRole("alert").waitFor();
 await dialog.getByRole("button",{name:"Try again"}).click();
 await dialog.getByRole("heading",{name:"Job result",exact:true}).waitFor();
 await dialog.getByText("16,194,453",{exact:true}).waitFor();
 assert.equal(await dialog.locator("pre").count(),0,"Job results must not render raw JSON");
 assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+2),true,"Job detail modal overflow: "+device);
 await page.screenshot({path:"browser-qa/"+device+"-job-dialog-test-fixture.png"});
 await dialog.getByRole("button",{name:"Close job details"}).click();
 await dialog.waitFor({state:"hidden"});
 await card.getByRole("button",{name:"View job details →"}).click();
 await dialog.getByRole("heading",{name:"Job result",exact:true}).waitFor();
 await page.keyboard.press("Escape");
 await dialog.waitFor({state:"hidden"});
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
