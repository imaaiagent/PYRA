import {ROBINHOOD_V4} from "./robinhood-network.mjs";
import {createHash} from "node:crypto";
import {AbiCoder,Interface,keccak256,toQuantity} from "ethers";
export const V4_RESEARCH_TASK="v4_pool_report";
export const V4_MANAGER=(process.env.ROBINHOOD_V4_POOL_MANAGER||ROBINHOOD_V4.poolManager).toLowerCase();
export const V4_STATE_VIEW=(process.env.ROBINHOOD_V4_STATE_VIEW||ROBINHOOD_V4.stateView).toLowerCase();
const ZERO="0x"+"0".repeat(40);
const abi=new Interface(["function poolManager() view returns(address)","function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)","function getLiquidity(bytes32) view returns(uint128)","function decimals() view returns(uint8)"]);
const exact=(o,k)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...k].sort().join(",");
const address=a=>typeof a==="string"&&/^0x[0-9a-f]{40}$/i.test(a);
const hash=h=>typeof h==="string"&&/^0x[0-9a-f]{64}$/i.test(h);
const block=n=>Number.isSafeInteger(n)&&n>0;
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
export function normalizeV4Task(t){
 if(!exact(t,["type","currency0","currency1","fee","tickSpacing","hooks","token","poolId","blockNumber"])||t.type!==V4_RESEARCH_TASK||![t.currency0,t.currency1,t.hooks,t.token].every(address)||!hash(t.poolId)||!block(t.blockNumber)||!Number.isInteger(t.fee)||!((t.fee>=0&&t.fee<=1000000)||t.fee===8388608)||!Number.isInteger(t.tickSpacing)||t.tickSpacing<1||t.tickSpacing>32767)throw Error("Invalid V4 pool task");
 const c0=t.currency0.toLowerCase(),c1=t.currency1.toLowerCase(),hooks=t.hooks.toLowerCase(),token=t.token.toLowerCase();
 if(c0>=c1||![c0,c1].includes(token))throw Error("Invalid V4 currency order or token");
 const id=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],[c0,c1,t.fee,t.tickSpacing,hooks]));
 if(id!==t.poolId.toLowerCase())throw Error("V4 pool key mismatch");
 return {type:V4_RESEARCH_TASK,currency0:c0,currency1:c1,fee:t.fee,tickSpacing:t.tickSpacing,hooks,token,poolId:id,blockNumber:t.blockNumber};
}
async function read(p,target,n,method,args=[]){
 const raw=await p.send("eth_call",[{to:target,data:abi.encodeFunctionData(method,args)},toQuantity(n)]);
 if(typeof raw!=="string"||raw.length>1026||!/^0x(?:[0-9a-f]{2})+$/i.test(raw))throw Error("Invalid V4 response: "+method);
 try{const result=abi.decodeFunctionResult(method,raw);if(abi.encodeFunctionResult(method,result).toLowerCase()!==raw.toLowerCase())throw Error("invalid");return result;}catch{throw Error("Noncanonical V4 response: "+method);}
}
async function canonical(p,n){const b=await p.getBlock(n);if(!b||b.number!==n||!hash(b.hash)||!block(b.timestamp))throw Error("Canonical block unavailable");return {hash:b.hash.toLowerCase(),timestamp:b.timestamp};}
async function code(p,a,n){const c=await p.getCode(a,n);if(typeof c!=="string"||c.length>131074||!/^0x(?:[0-9a-f]{2})+$/i.test(c))throw Error("Contract code unavailable");}
function ratio(a,b){let x=a,y=b;while(y){const r=x%y;x=y;y=r;}return [String(a/x),String(b/x)];}
export async function readV4State(poolId,blockNumber,p){
 if(!address(V4_MANAGER)||!address(V4_STATE_VIEW)||V4_MANAGER===ZERO||V4_STATE_VIEW===ZERO||V4_MANAGER===V4_STATE_VIEW)throw Error("Robinhood V4 deployment not configured");
 if(!hash(poolId)||!block(blockNumber))throw Error("Invalid V4 state request");
 if((await p.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const head=await p.getBlockNumber();if(!block(head)||head-blockNumber+1<12)throw Error("Insufficient confirmations");
 const before=await canonical(p,blockNumber);
 await Promise.all([code(p,V4_MANAGER,blockNumber),code(p,V4_STATE_VIEW,blockNumber)]);
 const [manager]=await read(p,V4_STATE_VIEW,blockNumber,"poolManager");
 if(manager.toLowerCase()!==V4_MANAGER)throw Error("StateView manager mismatch");
 const [[sqrt,tick,protocolFee,lpFee],[liquidity]]=await Promise.all([read(p,V4_STATE_VIEW,blockNumber,"getSlot0",[poolId]),read(p,V4_STATE_VIEW,blockNumber,"getLiquidity",[poolId])]);
 if(sqrt===0n)throw Error("Uninitialized V4 pool");
 if(sqrt<4295128739n||sqrt>=1461446703485210103287273052203988822378723970342n||tick< -887272n||tick>887272n||lpFee>1000000n)throw Error("Invalid V4 pool state");
 const after=await canonical(p,blockNumber);if(before.hash!==after.hash||before.timestamp!==after.timestamp)throw Error("Canonical block changed");
 return {chainId:4663,poolManager:V4_MANAGER,stateView:V4_STATE_VIEW,poolId:poolId.toLowerCase(),blockNumber,blockHash:before.hash,timestamp:before.timestamp,sqrtPriceX96:String(sqrt),tick:Number(tick),protocolFee:Number(protocolFee),lpFee:Number(lpFee),activeLiquidityRaw:String(liquidity)};
}
export async function executeV4Report(task,p){
 const t=normalizeV4Task(task),n=t.blockNumber;
 const state=await readV4State(t.poolId,n,p);
 const decimals=async a=>{if(a===ZERO)return 18;await code(p,a,n);const [d]=await read(p,a,n,"decimals");return Number(d);};
 const [d0,d1]=await Promise.all([decimals(t.currency0),decimals(t.currency1)]);
 const after=await canonical(p,n);if(after.hash!==state.blockHash||after.timestamp!==state.timestamp)throw Error("Canonical block changed");
 const sqrt=BigInt(state.sqrtPriceX96),a=sqrt*sqrt*10n**BigInt(d0),b=(1n<<192n)*10n**BigInt(d1);
 const available=BigInt(state.activeLiquidityRaw)>0n;
 const [num,den]=available?(t.token===t.currency0?ratio(a,b):ratio(b,a)):[null,null];
 const result={...t,...state,currency0Decimals:d0,currency1Decimals:d1,quoteToken:t.token===t.currency0?t.currency1:t.currency0,priceNumerator:num,priceDenominator:den,priceKind:"pool_spot_quote_per_token",priceStatus:available?"available":"no_active_liquidity",liquidityKind:"active_concentrated_liquidity_not_tvl"};
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifyV4Report(task,submitted,p){
 if(!exact(submitted,["result","digest","paymentAuthorized"])||submitted.paymentAuthorized!==false)throw Error("Invalid V4 report envelope");
 const expected=await executeV4Report(task,p);
 if(!exact(submitted.result,Object.keys(expected.result))||submitted.digest!==expected.digest||Object.keys(expected.result).some(k=>submitted.result[k]!==expected.result[k]))throw Error("V4 report evidence mismatch");
 return {state:"evidence_verified",taskType:V4_RESEARCH_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
