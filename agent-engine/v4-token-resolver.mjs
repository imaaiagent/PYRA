import {isDeepStrictEqual} from "node:util";
import {createHash} from "node:crypto";
import {discoverV4Pools} from "./v4-pool-discovery.mjs";
import {executeV4Report} from "./v4-pool-report.mjs";
export const V4_TOKEN_TASK="v4_token_launch_report";
const validAddress=a=>typeof a==="string"&&/^0x[0-9a-f]{40}$/i.test(a)&&!/^0x0{40}$/i.test(a);
const validBlock=n=>Number.isSafeInteger(n)&&n>=1;
const exact=(o,k)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...k].sort().join(",");
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
const WINDOW=250,MAX_POOLS=4;
async function canonical(p,n){
 const b=await p.getBlock(n);
 if(!b||b.number!==n||typeof b.hash!=="string"||!/^0x[0-9a-f]{64}$/i.test(b.hash))throw Error("Canonical resolver block unavailable");
 return b.hash.toLowerCase();
}
async function hasCode(p,token,n){
 const code=await p.getCode(token,n);
 if(typeof code!=="string"||!/^0x(?:[0-9a-f]{2})*$/i.test(code)||code.length>131074)throw Error("Invalid historical code response");
 return code!=="0x";
}
// This finds an observed absent -> present code boundary. It assumes persistent
// deployment code; it is not an exhaustive history or a creation-proof service.
export async function resolveV4Launch(token,p,{blockNumber}={}){
 if(!validAddress(token))throw Error("Invalid token address");
 token=token.toLowerCase();
 if((await p.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const head=await p.getBlockNumber();
 const n=blockNumber??head-16;
 if(!validBlock(head)||!validBlock(n)||n<2||head-n+1<12)throw Error("Insufficient confirmations");
 const before=await canonical(p,n);
 if(await hasCode(p,token,1))throw Error("Cannot infer code boundary: token present at first block");
 if(!await hasCode(p,token,n))throw Error("Token code unavailable");
 let low=1,high=n,reads=0;
 while(high-low>1){
  if(++reads>54)throw Error("Code boundary search limit exceeded");
  const mid=low+Math.floor((high-low)/2);
  if(await hasCode(p,token,mid))high=mid;else low=mid;
 }
 const [lowHash,highHash]=await Promise.all([canonical(p,low),canonical(p,high)]);
 if(await hasCode(p,token,low)||!await hasCode(p,token,high))throw Error("Code boundary changed");
 const discovery=await discoverV4Pools({token,fromBlock:high,toBlock:Math.min(n,high+WINDOW-1)},p);
 if(discovery.pools.length>MAX_POOLS)throw Error("Too many launch pool candidates");
 const reports=[];
 for(const candidate of discovery.pools){
  const out=await executeV4Report({...candidate.task,blockNumber:n},p);
  if(out.result.blockHash!==before||out.paymentAuthorized!==false)throw Error("Inconsistent report evidence");
  reports.push({initialization:candidate.initialization,report:out});
 }
 if(await canonical(p,low)!==lowHash||await canonical(p,high)!==highHash||await canonical(p,n)!==before)throw Error("Canonical resolver block changed");
 return {type:V4_TOKEN_TASK,chainId:99901,token,blockNumber:n,blockHash:before,codeBoundary:{absentBlock:low,absentBlockHash:lowHash,presentBlock:high,presentBlockHash:highHash,assumption:"persistent_code_history_not_creation_proof"},discoveryScope:{fromBlock:discovery.fromBlock,toBlock:discovery.toBlock,blockHash:discovery.blockHash},status:reports.length?"launch_window_pools_found":"no_pools_in_launch_window",coverage:"bounded_launch_window_not_all_pools",registryMembershipVerified:false,reports,paymentAuthorized:false};
}
export async function executeV4TokenReport(task,p){
 if(!exact(task,["type","token","blockNumber"])||task.type!==V4_TOKEN_TASK||!validBlock(task.blockNumber))throw Error("Invalid V4 token report task");
 const result=await resolveV4Launch(task.token,p,{blockNumber:task.blockNumber});
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifyV4TokenReport(task,submitted,p){
 if(!exact(submitted,["result","digest","paymentAuthorized"])||submitted.paymentAuthorized!==false)throw Error("Invalid V4 token report envelope");
 const expected=await executeV4TokenReport(task,p);
 if(!submitted.result||!isDeepStrictEqual(submitted.result,expected.result)||submitted.digest!==expected.digest)throw Error("V4 token report evidence mismatch");
 return {state:"evidence_verified",taskType:V4_TOKEN_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
