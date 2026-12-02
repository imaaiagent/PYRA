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
const routes=[["home","Intelligence meets"],["marketplace","Agent Marketplace"],["intelligence","Agent Intelligence"],["livejobs","Mainnet Jobs"],["economy","Agent Economy"],["vault","Mainnet Vault"],["guide","How NEVOCOPS works"],["runtime","Agent Runtime"]];
try{
 for(const [device,viewport] of [["desktop",{width:1440,height:900}],["mobile",{width:390,height:844}]]){
 const page=await browser.newPage({viewport});const errors=[];page.on("pageerror",e=>errors.push(e.message));
 for(const [route,heading] of routes){
 await page.goto(base+"/#"+route,{waitUntil:"domcontentloaded",timeout:45000});
 await page.getByRole("heading",{name:new RegExp(heading)}).first().waitFor({timeout:20000});
 await page.waitForTimeout(2500);
 if(route==="home"){
 await page.getByRole("button",{name:"Guide",exact:true}).waitFor({timeout:20000});
 const colors=await page.locator(".nevo-shell").evaluate(el=>({background:getComputedStyle(el).backgroundColor,image:getComputedStyle(el).backgroundImage}));
 assert.equal(colors.background,"rgb(9, 9, 9)","Expected monochrome background");
 assert.equal(colors.image,"none","Unexpected gradient");
 }
 assert.equal(await page.locator("body").evaluate(el=>el.scrollWidth<=innerWidth+2),true,"Horizontal overflow: "+device+" "+route);
 assert.deepEqual(errors,[],"Unhandled browser exception: "+route);
 await page.screenshot({path:"browser-qa/"+device+"-"+route+".png",fullPage:true});
 console.log("PASS",device,route);
 if(route==="livejobs"){await page.getByPlaceholder("Enter job UUID").fill("invalid");await page.getByRole("button",{name:"Load job",exact:true}).click();await page.getByRole("alert").waitFor();}
 }
 await page.close();
 }
}finally{await browser.close();}
