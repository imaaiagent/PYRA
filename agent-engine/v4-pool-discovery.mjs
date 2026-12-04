import {Interface,zeroPadValue} from "ethers";
import {V4_MANAGER,normalizeV4Task} from "./v4-pool-report.mjs";
const abi=new Interface(["event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)"]);
export const V4_INITIALIZE_TOPIC=abi.getEvent("Initialize").topicHash;
const address=a=>typeof a==="string"&&/^0x[0-9a-f]{40}$/i.test(a);
const hash=h=>typeof h==="string"&&/^0x[0-9a-f]{64}$/i.test(h);
const block=n=>Number.isSafeInteger(n)&&n>0;
const ZERO="0x"+"0".repeat(40);
const MAX_RANGE=2000,CHUNK=250,MAX_LOGS=128;
async function canonical(provider,n){
 const b=await provider.getBlock(n);
 if(!b||b.number!==n||!hash(b.hash))throw Error("Canonical discovery block unavailable");
 return b.hash.toLowerCase();
}
export function decodeV4Initialization(log,token,reportBlock){
 if(!address(token)||!block(reportBlock)||!log||log.address?.toLowerCase()!==V4_MANAGER||log.removed!==false||
 !block(log.blockNumber)||log.blockNumber>reportBlock||!hash(log.blockHash)||!hash(log.transactionHash)||
 !Number.isSafeInteger(log.index)||log.index<0||!Array.isArray(log.topics)||log.topics.length!==4||
 log.topics.some(t=>!hash(t))||log.topics[0].toLowerCase()!==V4_INITIALIZE_TOPIC.toLowerCase()||
 typeof log.data!=="string"||!/^0x[0-9a-f]{320}$/i.test(log.data))throw Error("Invalid V4 initialization log");
 const [id,currency0,currency1,fee,tickSpacing,hooks,sqrtPriceX96,tick]=abi.decodeEventLog("Initialize",log.data,log.topics);
 const encoded=abi.encodeEventLog("Initialize",[id,currency0,currency1,fee,tickSpacing,hooks,sqrtPriceX96,tick]);
 if(encoded.data.toLowerCase()!==log.data.toLowerCase()||encoded.topics.some((t,i)=>t.toLowerCase()!==log.topics[i].toLowerCase()))throw Error("Noncanonical V4 initialization log");
 if(sqrtPriceX96<4295128739n||sqrtPriceX96>=1461446703485210103287273052203988822378723970342n||tick< -887272n||tick>887272n)throw Error("Invalid initialization price state");
 const task=normalizeV4Task({type:"v4_pool_report",currency0,currency1,fee:Number(fee),tickSpacing:Number(tickSpacing),hooks,token,poolId:id,blockNumber:reportBlock});
 return {task,initialization:{blockNumber:log.blockNumber,blockHash:log.blockHash.toLowerCase(),transactionHash:log.transactionHash.toLowerCase(),logIndex:log.index}};
}
// Discovery is bounded and read-only. A hook filter is an operator-supplied
// candidate filter, NOT proof of launchpad registry membership.
export async function discoverV4Pools({token,fromBlock,toBlock},provider,{hooks=[]}={}){
 if(!address(token)||token.toLowerCase()===ZERO||!block(fromBlock)||!block(toBlock)||toBlock<fromBlock||toBlock-fromBlock+1>MAX_RANGE||
 !Array.isArray(hooks)||hooks.length>16||hooks.some(h=>!address(h)||h.toLowerCase()===ZERO))throw Error("Invalid V4 discovery scope");
 token=token.toLowerCase();
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const head=await provider.getBlockNumber();
 if(!block(head)||head-toBlock+1<12)throw Error("Insufficient confirmations");
 const before=await canonical(provider,toBlock);
 const code=await provider.getCode(V4_MANAGER,toBlock);
 if(typeof code!=="string"||!/^0x(?:[0-9a-f]{2})+$/i.test(code))throw Error("PoolManager code unavailable");
 const topic=zeroPadValue(token,32),byId=new Map(),seenBlocks=new Map();
 let count=0;
 for(let start=fromBlock;start<=toBlock;start+=CHUNK){
  const end=Math.min(toBlock,start+CHUNK-1);
  for(const topics of [[V4_INITIALIZE_TOPIC,null,topic],[V4_INITIALIZE_TOPIC,null,null,topic]]){
   const logs=await provider.getLogs({address:V4_MANAGER,fromBlock:start,toBlock:end,topics});
   if(!Array.isArray(logs)||(count+=logs.length)>MAX_LOGS)throw Error("Discovery result limit exceeded; narrow range");
   for(const log of logs){
    const c=decodeV4Initialization(log,token,toBlock);
    if(c.initialization.blockNumber<start||c.initialization.blockNumber>end)throw Error("Log outside discovery range");
    const n=c.initialization.blockNumber;
    if(!seenBlocks.has(n))seenBlocks.set(n,await canonical(provider,n));
    if(seenBlocks.get(n)!==c.initialization.blockHash)throw Error("Noncanonical initialization block");
    if(hooks.length&&!hooks.some(h=>h.toLowerCase()===c.task.hooks))continue;
    const old=byId.get(c.task.poolId);
    if(old&&JSON.stringify(old)!==JSON.stringify(c))throw Error("Conflicting pool initialization");
    byId.set(c.task.poolId,c);
   }
  }
 }
 for(const [n,h] of seenBlocks)if(await canonical(provider,n)!==h)throw Error("Canonical initialization block changed");
 if(await canonical(provider,toBlock)!==before)throw Error("Canonical discovery block changed");
 const pools=[...byId.values()].sort((a,b)=>a.initialization.blockNumber-b.initialization.blockNumber||a.initialization.logIndex-b.initialization.logIndex||a.task.poolId.localeCompare(b.task.poolId));
 return {chainId:99901,token,fromBlock,toBlock,blockHash:before,source:"pool_manager_initialize",scope:"bounded_initialization_range",hookFilter:hooks.map(h=>h.toLowerCase()),registryMembershipVerified:false,pools,paymentAuthorized:false};
}
