import {createHash} from "node:crypto";
import {normalizeTokenSupplyTask,executeTokenSupplyReport} from "./token-supply-report.mjs";
import {executeSecurityReport} from "./contract-security-report.mjs";
import {executeV4TokenReport} from "./v4-token-resolver.mjs";
import {executeV4VolumeReport} from "./v4-swap-volume.mjs";
import {normalizeHolderTask,executeHolderSample} from "./token-holder-sample.mjs";

export const INTELLIGENCE_TASK="market_intelligence_report";
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
const exact=(o,keys)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...keys].sort().join(",");
const addr=a=>typeof a==="string"&&/^0x[0-9a-f]{40}$/i.test(a)&&!/^0x0{40}$/i.test(a);
export function normalizeIntelligenceTask(t){
 if(!exact(t,["type","token","blockNumber","holderAddresses"])||t.type!==INTELLIGENCE_TASK||!Array.isArray(t.holderAddresses)||t.holderAddresses.length>32||!t.holderAddresses.every(addr))throw Error("Invalid intelligence task");
 const base=normalizeTokenSupplyTask({type:"token_supply_report",token:t.token,blockNumber:t.blockNumber});
 const holderAddresses=t.holderAddresses.length?normalizeHolderTask({type:"token_holder_sample_report",token:base.token,blockNumber:base.blockNumber,addresses:t.holderAddresses}).addresses:[];
 return {type:INTELLIGENCE_TASK,token:base.token,blockNumber:base.blockNumber,holderAddresses};
}
async function anchor(p,n){
 const b=await p.getBlock(n);
 if(!b||b.number!==n||typeof b.hash!=="string"||!/^0x[0-9a-f]{64}$/i.test(b.hash)||!Number.isSafeInteger(b.timestamp)||b.timestamp<1)throw Error("Intelligence block unavailable");
 return {hash:b.hash.toLowerCase(),timestamp:b.timestamp};
}
function checked(out,expectedType,hash){
 if(!out||out.paymentAuthorized!==false||out.result?.type!==expectedType||out.digest!==digest(out.result)||out.result.chainId!==99901||out.result.blockHash!==hash)throw Error("Inconsistent intelligence section evidence");
 return out;
}
// All sections are pinned to a single historical block. Transport or evidence
// failures propagate; absent optional inputs are never substituted with zeros.
export async function executeIntelligenceReport(task,p){
 const t=normalizeIntelligenceTask(task),n=t.blockNumber,token=t.token;
 if((await p.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const head=await p.getBlockNumber();
 if(!Number.isSafeInteger(head)||head-n+1<12)throw Error("Insufficient confirmations");
 const before=await anchor(p,n);
 const supply=checked(await executeTokenSupplyReport({type:"token_supply_report",token,blockNumber:n},p),"token_supply_report",before.hash);
 const security=checked(await executeSecurityReport({type:"contract_security_report",contract:token,blockNumber:n},p),"contract_security_report",before.hash);
 const launch=checked(await executeV4TokenReport({type:"v4_token_launch_report",token,blockNumber:n},p),"v4_token_launch_report",before.hash);
 const holders=t.holderAddresses.length?checked(await executeHolderSample({type:"token_holder_sample_report",token,blockNumber:n,addresses:t.holderAddresses},p),"token_holder_sample_report",before.hash):null;
 if(holders&&(holders.result.supplyDigest!==supply.digest||holders.result.totalSupplyRaw!==supply.result.totalSupplyRaw))throw Error("Intelligence supply evidence mismatch");
 if(supply.result.runtimeCodeBytes!==undefined&&supply.result.runtimeCodeBytes!==security.result.runtimeCodeBytes)throw Error("Intelligence bytecode length mismatch");
 const markets=[];
 for(const candidate of launch.result.reports){
  const state=checked(candidate.report,"v4_pool_report",before.hash);
  const r=state.result;
  if(r.token!==token||r.blockNumber!==n)throw Error("Intelligence pool scope mismatch");
  const pool={type:"v4_pool_report",currency0:r.currency0,currency1:r.currency1,fee:r.fee,tickSpacing:r.tickSpacing,hooks:r.hooks,token:r.token,poolId:r.poolId,blockNumber:n};
  const fromBlock=Math.max(1,n-249,candidate.initialization.blockNumber);
  const volume=await executeV4VolumeReport({type:"v4_swap_volume_report",pool,fromBlock},p);
  if(volume.paymentAuthorized!==false||volume.result.toBlockHash!==before.hash||volume.digest!==digest(volume.result))throw Error("Inconsistent intelligence volume evidence");
  markets.push({poolId:r.poolId,initialization:candidate.initialization,state,volume});
 }
 const after=await anchor(p,n);
 if(after.hash!==before.hash||after.timestamp!==before.timestamp)throw Error("Intelligence block changed");
 const result={...t,chainId:99901,blockHash:before.hash,timestamp:before.timestamp,sections:{supply,security,launch,holders,markets},availability:{supply:"observed",security:"observations_not_audit",markets:markets.length?"bounded_launch_pools":"no_pools_in_launch_window",holders:holders?"explicit_address_sample":"not_requested",volume24h:"not_computed_requires_indexed_coverage",usdPrice:"not_computed_no_oracle",usdTvl:"not_computed_no_valuation",topHolders:"not_computed_no_complete_index"},coverage:"single_block_bounded_v4_launch_research",registryMembershipVerified:false,paymentAuthorized:false};
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifyIntelligenceReport(task,submitted,p){
 if(!exact(submitted,["result","digest","paymentAuthorized"])||submitted.paymentAuthorized!==false)throw Error("Invalid intelligence report envelope");
 const expected=await executeIntelligenceReport(task,p);
 if(!submitted.result||digest(submitted.result)!==expected.digest||submitted.digest!==expected.digest)throw Error("Intelligence evidence mismatch");
 return {state:"evidence_verified",taskType:INTELLIGENCE_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
