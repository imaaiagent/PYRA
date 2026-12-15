import {JsonRpcProvider} from "ethers";
import {setTimeout as delay} from "node:timers/promises";
import {rateLimited} from "./smoke-paced-rpc.mjs";
const methods=new Set(["eth_chainId","eth_blockNumber","eth_getBlockByNumber","eth_getBlockByHash","eth_getBalance","eth_getCode","eth_call","eth_gasPrice","eth_maxPriorityFeePerGas","eth_feeHistory","eth_getTransactionCount","eth_getTransactionReceipt","eth_getTransactionByHash","eth_getLogs","eth_estimateGas"]);
export function readFailureCategory(e){
 if(rateLimited(e))return "rate_limited";
 const status=e?.info?.responseStatus??e?.response?.statusCode??e?.statusCode;
 if(typeof status==="number"&&status>=500&&status<=599)return "rpc_http_5xx";
 if(["TIMEOUT","NETWORK_ERROR"].includes(e?.code))return "rpc_network_unavailable";
 if(e?.code==="SERVER_ERROR")return "rpc_server_error";
 if(e?.code==="CALL_EXCEPTION")return "contract_call_reverted";
 return "read_unavailable";
}
export function createReadSender(send,{sleep=delay,clock=Date.now,spacing=750}={}){
 let tail=Promise.resolve(),last=null;
 return (method,params)=>{
 if(!methods.has(method))return Promise.reject(Error("Read-only RPC method required"));
 const run=tail.then(async()=>{
 for(let attempt=0;;attempt++){
 if(last!==null)await sleep(Math.max(0,spacing-(clock()-last)));
 last=clock();
 try{return await send(method,params);}catch(e){
 if(attempt>=2||!["rate_limited","rpc_http_5xx","rpc_network_unavailable","rpc_server_error"].includes(readFailureCategory(e)))throw e;
 await sleep(1000*2**attempt);
 }
 }
 });
 tail=run.catch(()=>{});return run;
 };
}
export class QueueReadProvider extends JsonRpcProvider{
 constructor(url){super(url,undefined,{batchMaxCount:1,cacheTimeout:-1});this.readSend=createReadSender((method,params)=>super.send(method,params));}
 send(method,params){return this.readSend(method,params);}
}
// Bound repeated polling even if a previous read failed.
export function createReadTick(intervalMs,clock=Date.now){
 let next=0,running=false;
 return async(task)=>{
 if(running||clock()<next)return {ran:false};
 running=true;
 try{return {ran:true,value:await task()};}
 finally{next=clock()+intervalMs;running=false;}
 };
}
