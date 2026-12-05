import {isDeepStrictEqual} from "node:util";
import {createHash} from "node:crypto";
import {Interface} from "ethers";
import {V4_MANAGER,normalizeV4Task,executeV4Report} from "./v4-pool-report.mjs";
export const V4_VOLUME_TASK="v4_swap_volume_report";
const abi=new Interface(["event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)"]);
export const SWAP_TOPIC=abi.getEvent("Swap").topicHash;
const exact=(o,k)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...k].sort().join(",");
const hash=h=>typeof h==="string"&&/^0x[0-9a-f]{64}$/i.test(h);
const block=n=>Number.isSafeInteger(n)&&n>0;
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
const abs=n=>n<0n?-n:n;
const MAX_BLOCKS=2000,CHUNK=250,MAX_EVENTS=512;
async function canonical(p,n){
 const b=await p.getBlock(n);
 if(!b||b.number!==n||!hash(b.hash)||!block(b.timestamp))throw Error("Canonical volume block unavailable");
 return {hash:b.hash.toLowerCase(),timestamp:b.timestamp};
}
export function normalizeVolumeTask(t){
 if(!exact(t,["type","pool","fromBlock"])||t.type!==V4_VOLUME_TASK||!block(t.fromBlock))throw Error("Invalid volume task");
 const pool=normalizeV4Task(t.pool);
 if(t.fromBlock>pool.blockNumber||pool.blockNumber-t.fromBlock+1>MAX_BLOCKS)throw Error("Volume range exceeds bound");
 return {type:V4_VOLUME_TASK,pool,fromBlock:t.fromBlock};
}
export function decodeSwap(log,poolId){
 if(!log||log.address?.toLowerCase()!==V4_MANAGER||log.removed!==false||!block(log.blockNumber)||!hash(log.blockHash)||!hash(log.transactionHash)||!Number.isSafeInteger(log.index)||log.index<0||!Array.isArray(log.topics)||log.topics.length!==3||log.topics.some(x=>!hash(x))||log.topics[0].toLowerCase()!==SWAP_TOPIC.toLowerCase()||log.topics[1].toLowerCase()!==poolId||typeof log.data!=="string"||!/^0x[0-9a-f]{384}$/i.test(log.data))throw Error("Invalid V4 swap log");
 const [id,sender,a0,a1,sqrt,liquidity,tick,fee]=abi.decodeEventLog("Swap",log.data,log.topics);
 const encoded=abi.encodeEventLog("Swap",[id,sender,a0,a1,sqrt,liquidity,tick,fee]);
 if(encoded.data.toLowerCase()!==log.data.toLowerCase()||encoded.topics.some((x,i)=>x.toLowerCase()!==log.topics[i].toLowerCase()))throw Error("Noncanonical V4 swap log");
 if(sqrt<4295128739n||sqrt>=1461446703485210103287273052203988822378723970342n||tick< -887272n||tick>887272n||fee>1000000n)throw Error("Invalid V4 swap state");
 return {blockNumber:log.blockNumber,blockHash:log.blockHash.toLowerCase(),transactionHash:log.transactionHash.toLowerCase(),logIndex:log.index,sender:sender.toLowerCase(),amount0:String(a0),amount1:String(a1),sqrtPriceX96:String(sqrt),liquidity:String(liquidity),tick:Number(tick),fee:Number(fee)};
}
// Swap events use the swapper's core balance delta: positive is output,
// negative is input. Hook adjustments to final settlement are not measured.
export function summarizeSwaps(events,tokenIs0){
 let buys=0,sells=0,other=0,tokenVolume=0n,quoteVolume=0n,buyQuote=0n,sellQuote=0n;
 const transactions=new Set();
 for(const e of events){
  const token=BigInt(tokenIs0?e.amount0:e.amount1),quote=BigInt(tokenIs0?e.amount1:e.amount0);
  transactions.add(e.transactionHash);
  if(token>0n&&quote<0n){buys++;buyQuote+=abs(quote);}
  else if(token<0n&&quote>0n){sells++;sellQuote+=abs(quote);}
  else{other++;continue;}
  tokenVolume+=abs(token);quoteVolume+=abs(quote);
 }
 return {swapCount:events.length,uniqueTransactions:transactions.size,buySwaps:buys,sellSwaps:sells,unclassifiedSwaps:other,tokenVolumeRaw:String(tokenVolume),quoteVolumeRaw:String(quoteVolume),buyQuoteVolumeRaw:String(buyQuote),sellQuoteVolumeRaw:String(sellQuote)};
}
export async function collectV4SwapPage({poolId,fromBlock,toBlock},p){
 const end=toBlock;
 if(!hash(poolId)||!block(fromBlock)||!block(end)||end<fromBlock||end-fromBlock+1>MAX_BLOCKS)throw Error("Invalid swap page range");
 poolId=poolId.toLowerCase();
 if((await p.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const head=await p.getBlockNumber();
 if(!block(head)||head-end+1<12)throw Error("Insufficient confirmations");
 const first=await canonical(p,fromBlock),last=await canonical(p,end);
 const events=[],seen=new Set(),blocks=new Map();
 for(let start=fromBlock;start<=end;start+=CHUNK){
  const stop=Math.min(end,start+CHUNK-1);
  const logs=await p.getLogs({address:V4_MANAGER,fromBlock:start,toBlock:stop,topics:[SWAP_TOPIC,poolId]});
  if(!Array.isArray(logs)||events.length+logs.length>MAX_EVENTS)throw Error("Volume event limit exceeded; narrow range");
  for(const log of logs){
   const e=decodeSwap(log,poolId);
   if(e.blockNumber<start||e.blockNumber>stop)throw Error("Swap outside requested range");
   const key=e.blockNumber+":"+e.logIndex;
   if(seen.has(key))throw Error("Duplicate V4 swap log");seen.add(key);
   if(!blocks.has(e.blockNumber))blocks.set(e.blockNumber,await canonical(p,e.blockNumber));
   if(blocks.get(e.blockNumber).hash!==e.blockHash)throw Error("Noncanonical swap block");
   events.push(e);
  }
 }
 events.sort((a,b)=>a.blockNumber-b.blockNumber||a.logIndex-b.logIndex);
 for(const [n,b] of blocks){const c=await canonical(p,n);if(c.hash!==b.hash||c.timestamp!==b.timestamp)throw Error("Canonical swap block changed");}
 const f=await canonical(p,fromBlock),l=await canonical(p,end);
 if(f.hash!==first.hash||f.timestamp!==first.timestamp||l.hash!==last.hash||l.timestamp!==last.timestamp)throw Error("Canonical volume boundary changed");
 return {events,first,last};
}
export async function executeV4VolumeReport(task,p){
 const t=normalizeVolumeTask(task),end=t.pool.blockNumber;
 const pool=await executeV4Report(t.pool,p);
 const {events,first,last}=await collectV4SwapPage({poolId:t.pool.poolId,fromBlock:t.fromBlock,toBlock:end},p);
 if(last.hash!==pool.result.blockHash)throw Error("Inconsistent pool block");
 const tokenIs0=t.pool.token===t.pool.currency0;
 const result={...t,chainId:99901,fromBlockHash:first.hash,toBlockHash:last.hash,fromTimestamp:first.timestamp,toTimestamp:last.timestamp,tokenDecimals:tokenIs0?pool.result.currency0Decimals:pool.result.currency1Decimals,quoteDecimals:tokenIs0?pool.result.currency1Decimals:pool.result.currency0Decimals,quoteToken:pool.result.quoteToken,...summarizeSwaps(events,tokenIs0),eventDigest:digest(events),coverage:"single_pool_bounded_blocks",volumeKind:"core_swap_deltas_excludes_unclassified_and_hook_settlement",paymentAuthorized:false};
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifyV4VolumeReport(task,submitted,p){
 if(!exact(submitted,["result","digest","paymentAuthorized"])||submitted.paymentAuthorized!==false)throw Error("Invalid volume envelope");
 const expected=await executeV4VolumeReport(task,p);
 if(!submitted.result||!isDeepStrictEqual(submitted.result,expected.result)||submitted.digest!==expected.digest)throw Error("Volume evidence mismatch");
 return {state:"evidence_verified",taskType:V4_VOLUME_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
