import {isDeepStrictEqual} from "node:util";
import {createHash} from "node:crypto";
import {Interface,toQuantity} from "ethers";
import {executeTokenSupplyReport} from "./token-supply-report.mjs";
export const HOLDER_SAMPLE_TASK="token_holder_sample_report";
const abi=new Interface(["function balanceOf(address) view returns(uint256)"]);
const address=a=>typeof a==="string"&&/^0x[0-9a-f]{40}$/i.test(a)&&!/^0x0{40}$/i.test(a);
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
export function normalizeHolderTask(t){
 if(!t||Object.keys(t).sort().join(",")!=="addresses,blockNumber,token,type"||t.type!==HOLDER_SAMPLE_TASK||!address(t.token)||!Number.isSafeInteger(t.blockNumber)||t.blockNumber<1||!Array.isArray(t.addresses)||t.addresses.length<1||t.addresses.length>32||!t.addresses.every(address))throw Error("Invalid holder sample task");
 const addresses=t.addresses.map(a=>a.toLowerCase()).sort();
 if(new Set(addresses).size!==addresses.length)throw Error("Duplicate holder address");
 return {type:HOLDER_SAMPLE_TASK,token:t.token.toLowerCase(),blockNumber:t.blockNumber,addresses};
}
export async function executeHolderSample(task,p){
 const t=normalizeHolderTask(task);
 const supply=await executeTokenSupplyReport({type:"token_supply_report",token:t.token,blockNumber:t.blockNumber},p);
 const total=BigInt(supply.result.totalSupplyRaw);
 const holders=[];
 let sum=0n;
 for(const a of t.addresses){
  const raw=await p.send("eth_call",[{to:t.token,data:abi.encodeFunctionData("balanceOf",[a])},toQuantity(t.blockNumber)]);
  if(typeof raw!=="string"||!/^0x[0-9a-f]{64}$/i.test(raw))throw Error("Invalid holder balance response");
  const [balance]=abi.decodeFunctionResult("balanceOf",raw);
  if(balance>total)throw Error("Holder balance exceeds reported supply");
  sum+=balance;
  holders.push({address:a,balanceRaw:String(balance),shareBps:total===0n?null:String(balance*10000n/total)});
 }
 if(sum>total)throw Error("Sample balances exceed reported supply");
 const block=await p.getBlock(t.blockNumber);
 if(!block||block.number!==t.blockNumber||block.hash?.toLowerCase()!==supply.result.blockHash||block.timestamp!==supply.result.timestamp)throw Error("Canonical holder block changed");
 const result={...t,chainId:99901,blockHash:supply.result.blockHash,timestamp:supply.result.timestamp,decimals:supply.result.decimals,totalSupplyRaw:String(total),sampleBalanceRaw:String(sum),sampleShareBps:total===0n?null:String(sum*10000n/total),sampleNonzeroAddresses:holders.filter(h=>h.balanceRaw!=="0").length,holders,coverage:"explicit_address_sample_not_holder_distribution",shareBasis:"reported_total_supply_rounded_down_bps",supplyDigest:supply.digest,paymentAuthorized:false};
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifyHolderSample(task,submitted,p){
 if(!submitted||Object.keys(submitted).sort().join(",")!=="digest,paymentAuthorized,result"||submitted.paymentAuthorized!==false)throw Error("Invalid holder sample envelope");
 const expected=await executeHolderSample(task,p);
 if(!submitted.result||!isDeepStrictEqual(submitted.result,expected.result)||submitted.digest!==expected.digest)throw Error("Holder sample evidence mismatch");
 return {state:"evidence_verified",taskType:HOLDER_SAMPLE_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
