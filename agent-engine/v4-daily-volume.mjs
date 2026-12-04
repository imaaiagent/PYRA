import {createHash} from "node:crypto";
import {normalizeV4Task,executeV4Report} from "./v4-pool-report.mjs";
import {collectV4SwapPage,summarizeSwaps} from "./v4-swap-volume.mjs";
export const DAILY_VOLUME_TASK="v4_daily_volume_report";
const DAY=86400,PAGE=2000,MAX_PAGES=2000,MAX_EVENTS=50000;
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/i.test(x);
const valid=n=>Number.isSafeInteger(n)&&n>0;
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
async function blockAt(p,n){
 const b=await p.getBlock(n);
 if(!b||b.number!==n||!hash(b.hash)||!valid(b.timestamp))throw Error("Daily boundary unavailable");
 return {number:n,hash:b.hash.toLowerCase(),timestamp:b.timestamp};
}
export async function planDailyVolume(pool,p){
 const t=normalizeV4Task(pool),end=t.blockNumber;
 if((await p.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const head=await p.getBlockNumber();
 if(!valid(head)||head-end+1<12)throw Error("Insufficient confirmations");
 const last=await blockAt(p,end),cutoff=last.timestamp-DAY;
 const genesis=await blockAt(p,1);
 if(genesis.timestamp>cutoff)throw Error("Full 24-hour history unavailable");
 let low=1,high=end;
 while(high-low>1){
  const mid=low+Math.floor((high-low)/2),b=await blockAt(p,mid);
  if(b.timestamp<=cutoff)low=mid;else high=mid;
 }
 const previous=await blockAt(p,low),first=await blockAt(p,high);
 if(previous.timestamp>cutoff||first.timestamp<=cutoff||first.timestamp>last.timestamp||high!==low+1)throw Error("Daily timestamp boundary mismatch");
 const pages=Math.ceil((end-high+1)/PAGE);
 if(pages>MAX_PAGES)throw Error("Daily scan exceeds maximum page count");
 const again=await blockAt(p,end);
 if(again.hash!==last.hash||again.timestamp!==last.timestamp)throw Error("Daily anchor changed");
 return {pool:t,cutoffExclusive:cutoff,previous,first,last,pageCount:pages,windowSeconds:DAY};
}
export function dailyPageRange(plan,index){
 if(!Number.isInteger(index)||index<0||index>=plan.pageCount)throw Error("Invalid daily page index");
 const fromBlock=plan.first.number+index*PAGE;
 return {poolId:plan.pool.poolId,fromBlock,toBlock:Math.min(fromBlock+PAGE-1,plan.last.number)};
}
// Each page is read and rechecked separately. An indexer can persist these pages
// using the plan digest, but persisted page content is not trusted by the verifier.
export async function readDailyPage(plan,index,p){
 const range=dailyPageRange(plan,index),page=await collectV4SwapPage(range,p);
 if(page.first.timestamp<=plan.cutoffExclusive||page.last.timestamp>plan.last.timestamp)throw Error("Page outside time window");
 if(index===0&&page.first.hash!==plan.first.hash||index===plan.pageCount-1&&page.last.hash!==plan.last.hash)throw Error("Daily page anchor mismatch");
 return {index,range,...page};
}
export function aggregateDailyPages(plan,pages){
 if(!Array.isArray(pages)||pages.length!==plan.pageCount)throw Error("Incomplete daily coverage");
 const events=[],seen=new Set(),pageDigests=[];
 for(let i=0;i<pages.length;i++){
  const page=pages[i],range=dailyPageRange(plan,i);
  if(page.index!==i||JSON.stringify(page.range)!==JSON.stringify(range)||!Array.isArray(page.events)||!hash(page.first?.hash)||!hash(page.last?.hash)||page.first.timestamp<=plan.cutoffExclusive||page.last.timestamp>plan.last.timestamp||page.first.timestamp>page.last.timestamp)throw Error("Invalid daily page");
  if(i===0&&page.first.hash!==plan.first.hash||i===pages.length-1&&page.last.hash!==plan.last.hash)throw Error("Daily page anchor mismatch");
  for(const e of page.events){
   const id=e.blockNumber+":"+e.logIndex;
   if(!valid(e.blockNumber)||e.blockNumber<range.fromBlock||e.blockNumber>range.toBlock||seen.has(id))throw Error("Duplicate or out-of-range daily event");
   if(events.length>=MAX_EVENTS)throw Error("Daily event budget exceeded");
   seen.add(id);events.push(e);
  }
  pageDigests.push(digest(page));
 }
 events.sort((a,b)=>a.blockNumber-b.blockNumber||a.logIndex-b.logIndex);
 return {...summarizeSwaps(events,plan.pool.token===plan.pool.currency0),eventDigest:digest(events),pageDigests};
}
export async function executeDailyVolumeReport(task,p,{maxPages=8}={}){
 if(!task||Object.keys(task).sort().join(",")!=="pool,type"||task.type!==DAILY_VOLUME_TASK||!Number.isInteger(maxPages)||maxPages<1||maxPages>MAX_PAGES)throw Error("Invalid daily volume task or budget");
 const plan=await planDailyVolume(task.pool,p);
 if(plan.pageCount>maxPages)throw Error("Daily scan requires indexed or explicitly budgeted pages");
 const pool=await executeV4Report(plan.pool,p);
 const pages=[];
 let collected=0;
 for(let i=0;i<plan.pageCount;i++){
  const page=await readDailyPage(plan,i,p);
  collected+=page.events.length;
  if(collected>MAX_EVENTS)throw Error("Daily event budget exceeded");
  pages.push(page);
 }
 const totals=aggregateDailyPages(plan,pages);
 for(const page of pages){
  const first=await blockAt(p,page.range.fromBlock),last=await blockAt(p,page.range.toBlock);
  if(first.hash!==page.first.hash||last.hash!==page.last.hash)throw Error("Daily page boundary changed");
 }
 for(const b of [plan.previous,plan.first,plan.last]){
  const current=await blockAt(p,b.number);
  if(current.hash!==b.hash||current.timestamp!==b.timestamp)throw Error("Daily anchor changed");
 }
 if(pool.result.blockHash!==plan.last.hash)throw Error("Daily pool anchor mismatch");
 const is0=plan.pool.token===plan.pool.currency0;
 const result={type:DAILY_VOLUME_TASK,plan,...totals,chainId:99901,tokenDecimals:is0?pool.result.currency0Decimals:pool.result.currency1Decimals,quoteDecimals:is0?pool.result.currency1Decimals:pool.result.currency0Decimals,quoteToken:pool.result.quoteToken,coverage:"single_pool_24h_confirmed_block_window",volumeKind:"core_swap_deltas_excludes_unclassified_and_hook_settlement",paymentAuthorized:false};
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifyDailyVolumeReport(task,submitted,p,options){
 if(!submitted||Object.keys(submitted).sort().join(",")!=="digest,paymentAuthorized,result"||submitted.paymentAuthorized!==false)throw Error("Invalid daily volume envelope");
 const expected=await executeDailyVolumeReport(task,p,options);
 if(!submitted.result||digest(submitted.result)!==expected.digest||submitted.digest!==expected.digest)throw Error("Daily volume evidence mismatch");
 return {state:"evidence_verified",taskType:DAILY_VOLUME_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
