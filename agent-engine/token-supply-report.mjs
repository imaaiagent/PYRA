import {createHash} from "node:crypto";
import {Interface,toQuantity} from "ethers";
export const TOKEN_RESEARCH_TASK="token_supply_report";
const ABI=new Interface(["function name() view returns(string)","function symbol() view returns(string)","function decimals() view returns(uint8)","function totalSupply() view returns(uint256)"]);
const exact=(o,keys)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...keys].sort().join(",");
const hash=s=>createHash("sha256").update(s).digest("hex");
const validBlock=n=>Number.isSafeInteger(n)&&n>0;
const validHash=h=>typeof h==="string"&&/^0x[0-9a-f]{64}$/i.test(h);
export function normalizeTokenSupplyTask(t){
 if(!exact(t,["type","token","blockNumber"])||t.type!==TOKEN_RESEARCH_TASK||typeof t.token!=="string"||!/^0x[0-9a-f]{40}$/i.test(t.token)||/^0x0{40}$/i.test(t.token)||!validBlock(t.blockNumber))throw Error("Invalid token supply task");
 return {type:TOKEN_RESEARCH_TASK,token:t.token.toLowerCase(),blockNumber:t.blockNumber};
}
async function blockAt(p,n){
 const b=await p.getBlock(n);
 if(!b||b.number!==n||!validHash(b.hash)||!validBlock(b.timestamp))throw Error("Canonical block unavailable");
 return {hash:b.hash.toLowerCase(),timestamp:b.timestamp};
}
async function read(p,t,method){
 const response=await p.send("eth_call",[{to:t.token,data:ABI.encodeFunctionData(method)},toQuantity(t.blockNumber)]);
 if(typeof response!=="string"||response.length>8194||!/^0x(?:[0-9a-f]{2})+$/i.test(response))throw Error("Invalid token response: "+method);
 let decoded;
 try{decoded=ABI.decodeFunctionResult(method,response)[0];}
 catch{throw Error("Noncanonical token response: "+method);}
 // Reject extra or noncanonical data rather than interpreting ambiguous results.
 if(ABI.encodeFunctionResult(method,[decoded]).toLowerCase()!==response.toLowerCase())throw Error("Noncanonical token response: "+method);
 return decoded;
}
function metadataUnavailable(e){
 // Transport failures are not missing metadata; propagate instead of guessing.
 if(e?.info?.error?.code===-32017||/rate limit|too many requests|429/i.test([e?.message,e?.info?.error?.message].join(" ")))return false;
 return (e?.code==="CALL_EXCEPTION"&&(!e.info?.error||/execution reverted|revert(?:ed)?$/i.test(e.info.error.message??"")))||/^Noncanonical token response:|^Invalid token response:/.test(e?.message??"");
}
async function optionalMetadata(p,t,method){
 try{const value=await read(p,t,method);
  if(typeof value!=="string"||value.length<1||value.length>128||/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value))return null;
  return value;
 }catch(e){if(metadataUnavailable(e))return null;throw e;}
}
// Metadata is optional under ERC-20. Missing metadata stays null; supply never does.
export async function executeTokenSupplyReport(task,provider){
 const t=normalizeTokenSupplyTask(task);
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const head=await provider.getBlockNumber();
 if(!validBlock(head)||head-t.blockNumber+1<12)throw Error("Insufficient confirmations");
 const before=await blockAt(provider,t.blockNumber);
 const code=await provider.getCode(t.token,t.blockNumber);
 if(typeof code!=="string"||code.length>131074||!/^0x(?:[0-9a-f]{2})+$/i.test(code))throw Error("Token contract code unavailable");
 const supply=await read(provider,t,"totalSupply");
 if(typeof supply!=="bigint"||supply<0n||supply>=2n**256n)throw Error("Invalid token supply");
 const [name,symbol,decimals]=await Promise.all([optionalMetadata(provider,t,"name"),optionalMetadata(provider,t,"symbol"),read(provider,t,"decimals").then(v=>typeof v==="bigint"&&v>=0n&&v<=255n?Number(v):null).catch(e=>{if(metadataUnavailable(e))return null;throw e;})]);
 const after=await blockAt(provider,t.blockNumber);
 if(before.hash!==after.hash||before.timestamp!==after.timestamp)throw Error("Canonical block changed");
 const result={...t,chainId:99901,blockHash:before.hash,timestamp:before.timestamp,contractCodeSha256:hash(Buffer.from(code.slice(2),"hex")),name,symbol,decimals,totalSupplyRaw:String(supply)};
 return {result,digest:hash(JSON.stringify(result)),paymentAuthorized:false};
}
export async function verifyTokenSupplyReport(task,submitted,provider){
 if(!exact(submitted,["result","digest","paymentAuthorized"])||submitted.paymentAuthorized!==false)throw Error("Invalid token report envelope");
 const expected=await executeTokenSupplyReport(task,provider);
 if(!exact(submitted.result,Object.keys(expected.result))||submitted.digest!==expected.digest||Object.keys(expected.result).some(k=>submitted.result[k]!==expected.result[k]))throw Error("Token report evidence mismatch");
 return {state:"evidence_verified",taskType:TOKEN_RESEARCH_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
