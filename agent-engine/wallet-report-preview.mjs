import {executeWalletBalanceReport,verifyWalletBalanceReport} from "./wallet-balance-report.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
const spans=new Set(["100","1000","5000"]);
export function reportRequest(owner,span,env=process.env){
 if(typeof owner!=="string"||!/^0x[0-9a-f]{40}$/.test(owner)||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||!externalOwnerAllowed(owner,env))return {status:403,error:"Pilot access required"};
 if(!spans.has(span))return {status:400,error:"Invalid block window"};
 return {status:200,span:Number(span),owner};
}
export async function runWalletReport({provider,owner,span,env=process.env}){
 const request=reportRequest(owner,span,env);
 if(request.status!==200)return request;
 const latest=await provider.getBlockNumber(),toBlock=latest-12,fromBlock=toBlock-request.span;
 if(!Number.isSafeInteger(latest)||fromBlock<1)throw Error("Block window unavailable");
 const task={type:"wallet_balance_report",address:request.owner,fromBlock,toBlock};
 const output=await executeWalletBalanceReport(task,provider);
 const evidence=await verifyWalletBalanceReport(task,output,provider);
 return {status:200,report:output.result,digest:output.digest,evidence,paymentAuthorized:false,mode:"read_only"};
}
