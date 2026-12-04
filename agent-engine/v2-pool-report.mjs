import {createHash} from "node:crypto";
import {Interface,toQuantity} from "ethers";
export const POOL_RESEARCH_TASK="v2_pool_report";
const abi=new Interface(["function factory() view returns(address)","function token0() view returns(address)","function token1() view returns(address)","function getPair(address,address) view returns(address)","function getReserves() view returns(uint112,uint112,uint32)","function decimals() view returns(uint8)","function balanceOf(address) view returns(uint256)"]);
const exact=(o,k)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...k].sort().join(",");
const addr=a=>typeof a==="string"&&/^0x[0-9a-f]{40}$/i.test(a)&&!/^0x0{40}$/i.test(a);
const block=n=>Number.isSafeInteger(n)&&n>0;
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
export function normalizePoolTask(t){
 if(!exact(t,["type","factory","pool","token","quoteToken","blockNumber"])||t.type!==POOL_RESEARCH_TASK||![t.factory,t.pool,t.token,t.quoteToken].every(addr)||new Set([t.factory,t.pool,t.token,t.quoteToken].map(a=>a.toLowerCase())).size!==4||!block(t.blockNumber))throw Error("Invalid pool report task");
 return {type:POOL_RESEARCH_TASK,factory:t.factory.toLowerCase(),pool:t.pool.toLowerCase(),token:t.token.toLowerCase(),quoteToken:t.quoteToken.toLowerCase(),blockNumber:t.blockNumber};
}
async function read(p,target,n,method,args=[]){
 const raw=await p.send("eth_call",[{to:target,data:abi.encodeFunctionData(method,args)},toQuantity(n)]);
 if(typeof raw!=="string"||raw.length>1026||!/^0x(?:[0-9a-f]{2})+$/i.test(raw))throw Error("Invalid pool response: "+method);
 try{
  const values=abi.decodeFunctionResult(method,raw);
  if(abi.encodeFunctionResult(method,values).toLowerCase()!==raw.toLowerCase())throw Error("invalid");
  return values;
 }catch{throw Error("Noncanonical pool response: "+method);}
}
async function canonical(p,n){
 const b=await p.getBlock(n);
 if(!b||b.number!==n||typeof b.hash!=="string"||!/^0x[0-9a-f]{64}$/i.test(b.hash)||!block(b.timestamp))throw Error("Canonical block unavailable");
 return {hash:b.hash.toLowerCase(),timestamp:b.timestamp};
}
function ratio(a,b){let x=a,y=b;while(y!==0n){const r=x%y;x=y;y=r;}return [String(a/x),String(b/x)];}
// Explicit operator-supplied trust configuration, never derived from the task.
// No factory is trusted by default. No USD oracle or trade execution.
export async function executePoolReport(task,provider,{trustedFactories=[]}={}){
 const t=normalizePoolTask(task);
 if(!Array.isArray(trustedFactories)||trustedFactories.length>32||!trustedFactories.every(addr)||!trustedFactories.some(a=>a.toLowerCase()===t.factory))throw Error("Untrusted pool factory");
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const head=await provider.getBlockNumber();
 if(!block(head)||head-t.blockNumber+1<12)throw Error("Insufficient confirmations");
 const n=t.blockNumber,before=await canonical(provider,n);
 const codes=await Promise.all([t.factory,t.pool,t.token,t.quoteToken].map(a=>provider.getCode(a,n)));
 if(codes.some(c=>typeof c!=="string"||c.length>131074||!/^0x(?:[0-9a-f]{2})+$/i.test(c)))throw Error("Contract code unavailable");
 const [[factory],[token0],[token1],[pair]]=await Promise.all([read(provider,t.pool,n,"factory"),read(provider,t.pool,n,"token0"),read(provider,t.pool,n,"token1"),read(provider,t.factory,n,"getPair",[t.token,t.quoteToken])]);
 const a=token0.toLowerCase(),b=token1.toLowerCase();
 if(factory.toLowerCase()!==t.factory||pair.toLowerCase()!==t.pool||!((a===t.token&&b===t.quoteToken)||(b===t.token&&a===t.quoteToken)))throw Error("Pool identity mismatch");
 const [[r0,r1,lastUpdate],[td],[qd],[tokenBalance],[quoteBalance]]=await Promise.all([read(provider,t.pool,n,"getReserves"),read(provider,t.token,n,"decimals"),read(provider,t.quoteToken,n,"decimals"),read(provider,t.token,n,"balanceOf",[t.pool]),read(provider,t.quoteToken,n,"balanceOf",[t.pool])]);
 const tokenReserve=a===t.token?r0:r1,quoteReserve=a===t.token?r1:r0;
 const matches=tokenReserve===tokenBalance&&quoteReserve===quoteBalance;
 const priceAvailable=tokenReserve>0n&&quoteReserve>0n&&matches;
 const [priceNumerator,priceDenominator]=priceAvailable?ratio(quoteReserve*10n**td,tokenReserve*10n**qd):[null,null];
 const after=await canonical(provider,n);
 if(before.hash!==after.hash||before.timestamp!==after.timestamp)throw Error("Canonical block changed");
 const result={...t,chainId:99901,blockHash:before.hash,timestamp:before.timestamp,tokenDecimals:Number(td),quoteDecimals:Number(qd),tokenReserveRaw:String(tokenReserve),quoteReserveRaw:String(quoteReserve),tokenBalanceRaw:String(tokenBalance),quoteBalanceRaw:String(quoteBalance),reservesMatchBalances:matches,lastReserveUpdate32:Number(lastUpdate),priceNumerator,priceDenominator,priceKind:"pool_spot_quote_per_token",priceStatus:priceAvailable?"available":matches?"empty_reserves":"reserve_balance_mismatch"};
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifyPoolReport(task,submitted,provider,options){
 if(!exact(submitted,["result","digest","paymentAuthorized"])||submitted.paymentAuthorized!==false)throw Error("Invalid pool report envelope");
 const expected=await executePoolReport(task,provider,options);
 if(!exact(submitted.result,Object.keys(expected.result))||submitted.digest!==expected.digest||Object.keys(expected.result).some(k=>submitted.result[k]!==expected.result[k]))throw Error("Pool report evidence mismatch");
 return {state:"evidence_verified",taskType:POOL_RESEARCH_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
