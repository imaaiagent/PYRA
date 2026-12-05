import {formatEther,formatUnits} from "ethers";
import {jobUuid,jobType,isResearchTrial} from "./job-lifecycle.js";
export const hasJobResult=j=>j?.has_result===true||!!j?.result?.result;
export const hasVerifiedResult=j=>hasJobResult(j)&&j.evidence_status==="verified";
const clean=v=>v==null?"Unavailable":String(v).replace(/[\r\n\t]+/g," ").replace(/[\u0000-\u001f\u007f]/g,"");
const time=v=>{if(v==null)return "Unavailable";const d=new Date(v);return Number.isFinite(d.getTime())?d.toISOString():"Unavailable";};
const amount=v=>{try{return formatEther(v)+" HYPE";}catch{return "Unavailable";}};
const supply=r=>{try{return Number.isInteger(r.decimals)&&r.decimals>=0&&r.decimals<=80?formatUnits(BigInt(r.totalSupplyRaw),r.decimals):clean(r.totalSupplyRaw)+" raw units";}catch{return "Unavailable";}};
const observed=v=>v?.status==="value_observed"?clean(v.value):clean(v?.status);
const target=v=>v?clean(v.address)+" · "+(v.hasCode?"runtime code observed":"no runtime code"):"None observed";
const types={
 contract_security_report:{title:"Contract security observations",fields:r=>[["Contract",r.contract],["Block",r.blockNumber],["Block hash",r.blockHash],["Runtime bytecode (bytes)",r.runtimeCodeBytes],["Runtime code hash",r.runtimeCodeHash],["Minimal proxy target",target(r.minimalProxyTarget)],["Implementation",target(r.implementation)],["Admin",target(r.admin)],["Beacon",target(r.beacon)],["Beacon target",target(r.beaconTarget)],["Owner getter",observed(r.owner)],["Paused getter",observed(r.paused)],["Indicators",Array.isArray(r.signals)&&r.signals.length?r.signals.join(", "):"No listed indicators observed"]],note:"Read-only standard proxy and getter observations. Not a security audit or proof of safety. No payment."},
 chain_snapshot:{title:"Elysium chain snapshot",fields:r=>[["Block number",r.blockNumber],["Chain ID",r.chainId],["Block timestamp (UTC)",time(r.timestamp*1000)],["Block hash",r.blockHash]],note:"Historical chain observation at the recorded block, not a current market report."},
 wallet_balance_report:{title:"Wallet balance report",fields:r=>[["Wallet",r.address],["From block",r.fromBlock],["From block hash",r.fromBlockHash],["To block",r.toBlock],["To block hash",r.toBlockHash],["Starting balance",amount(r.startBalanceWei)],["Ending balance",amount(r.endBalanceWei)],["Net balance change",amount(r.netChangeWei)]],note:"Net balance change is not a breakdown of transfers or trading profit."},
 token_supply_report:{title:"Token supply report",fields:r=>[["Token contract",r.token],["Name",r.name],["Symbol",r.symbol],["Decimals",r.decimals],["Total supply",supply(r)],["Raw supply",r.totalSupplyRaw],["Block",r.blockNumber],["Block hash",r.blockHash],["Contract fingerprint",r.contractCodeSha256]],note:"Read-only research trial; no payment. Total supply is not circulating supply, price, market cap or safety assessment."}
};
export function buildJobReport(job){
 const r=job?.result?.result,type=jobType(job);
 if(!jobUuid(job?.id)||!r||r.type!==type||!Object.hasOwn(types,type)||typeof job.result.digest!=="string"||!/^[a-f0-9]{64}$/i.test(job.result.digest))return null;
 const spec=types[type],verified=job.evidence_status==="verified"&&job.evidence_result_digest===job.result.digest;
 const settled=job.status==="completed"&&job.payment_status==="confirmed";
 const fields=spec.fields(r);
 const meta=[["Job ID",job.id],["Payer agent",job.payer_agent],["Worker agent",job.worker_agent],["Created at (UTC)",time(job.created_at)],["Evidence",verified?"Verified at recorded check":"Not verified for this result"],["Verification source",verified?job.evidence_source:null],["Evidence checked at (UTC)",verified?time(job.evidence_checked_at):null],["Result digest",job.result.digest],["Payment status",isResearchTrial(job)?"Not payable":settled?"Confirmed":job.payment_status??"Not confirmed"],["Reward",isResearchTrial(job)?"No payment":amount(job.reward_wei)],["Payment transaction",settled?job.payment_tx_hash:null]];
 const lines=a=>a.map(([k,v])=>k+": "+clean(v));
 return {filename:"nevocops-"+type+"-"+job.id+".txt",text:[spec.title,"NEVOCOPS job deliverable","",...lines(fields),"",...lines(meta),"",spec.note,"Recorded evidence is a historical check, not a guarantee of current finality or payment authorization."].join("\n")+"\n"};
}
