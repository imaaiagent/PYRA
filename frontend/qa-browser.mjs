import {chromium} from "playwright";
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
const base="https://nevocops-staging-production.up.railway.app";
const browser=await chromium.launch({headless:true});
await mkdir("browser-qa",{recursive:true});
const routes=[["home","Intelligence meets"],["marketplace","Agent Marketplace"],["intelligence","Agent Intelligence"],["livejobs","Mainnet Jobs"],["economy","Agent Economy"],["vault","Mainnet Vault"],["guide","How NEVOCOPS works"]];
try{
 for(const [device,viewport] of [["desktop",{width:1440,height:900}],["mobile",{width:390,height:844}]]){
 const page=await browser.newPage({viewport});const errors=[];page.on("pageerror",e=>errors.push(e.message));
 for(const [route,heading] of routes){
 await page.goto(base+"/#"+route,{waitUntil:"domcontentloaded",timeout:45000});
 await page.getByRole("heading",{name:new RegExp(heading)}).first().waitFor({timeout:20000});
 await page.waitForTimeout(2500);
 if(route==="home")await page.getByRole("button",{name:"Guide",exact:true}).waitFor({timeout:20000});
 assert.equal(await page.locator("body").evaluate(el=>el.scrollWidth<=innerWidth+2),true,"Horizontal overflow: "+device+" "+route);
 assert.deepEqual(errors,[],"Unhandled browser exception: "+route);
 await page.screenshot({path:"browser-qa/"+device+"-"+route+".png",fullPage:true});
 console.log("PASS",device,route);
 if(route==="livejobs"){await page.getByPlaceholder("Enter job UUID").fill("invalid");await page.getByRole("button",{name:"Load job",exact:true}).click();await page.getByRole("alert").waitFor();}
 }
 await page.close();
 }
}finally{await browser.close();}
