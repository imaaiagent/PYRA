import {Contract,Interface,TypedDataEncoder,getAddress,ZeroAddress,id,keccak256,verifyTypedData} from "ethers";
import {verifyRegisteredTask} from "./capability-registry.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hash=/^0x[0-9a-f]{64}$/i;
const integer=x=>{if(typeof x!=="string"||!/^[1-9][0-9]{0,77}$/.test(x)||BigInt(x)>=2n**256n)throw Error("Invalid router integer");return x;};
const addr=x=>{const a=getAddress(x);if(a===ZeroAddress)throw Error("Invalid router address");return a;};
const TYPES={Voucher:[{name:"jobId",type:"bytes32"},{name:"payer",type:"uint256"},{name:"worker",type:"uint256"},{name:"reward",type:"uint256"},{name:"evidenceDigest",type:"bytes32"},{name:"epoch",type:"uint256"},{name:"deadline",type:"uint256"}]};
const tuple="(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline)";
export const ROUTER_ABI=["function vault() view returns(address)","function policy(uint256) view returns(tuple(address owner,tuple(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256 epoch,uint256 spentTotal,uint256 spentToday,uint256 day))","function recipientAllowed(uint256,uint256,uint256) view returns(bool)","function settled(bytes32) view returns(bool)","function checkVoucher("+tuple+",bytes) view returns(bytes32)","function settle("+tuple+",bytes)","event JobSettled(bytes32 indexed jobId,uint256 indexed payer,uint256 indexed worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,bytes32 voucherDigest)","event GasCredited(bytes32 indexed jobId,uint256 indexed payer,address indexed relayer,uint256 amount)"];
const routerAbi=new Interface(ROUTER_ABI),vaultAbi=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
export function routerTypedData({routerAddress,job,epoch,deadline}){
 if(!uuid.test(job?.id||"")||! /^[0-9a-f]{64}$/.test(job.result_digest||"")||!Number.isSafeInteger(deadline)||deadline<=0)throw Error("Invalid router job");
 const message={jobId:id("VERION_JOB_V1:"+job.id),payer:integer(job.payer_agent),worker:integer(job.worker_agent),reward:integer(job.reward_wei),evidenceDigest:"0x"+job.result_digest,epoch:integer(String(epoch)),deadline:String(deadline)};
 if(message.payer===message.worker||message.evidenceDigest==="0x"+"0".repeat(64))throw Error("Invalid router job");
 const domain={name:"VERION Settlement Router",version:"1",chainId:4663,verifyingContract:addr(routerAddress)};
 return {domain,types:TYPES,message,digest:TypedDataEncoder.hash(domain,TYPES,message)};
}
// Read only, independently recheck evidence and exclude every legacy reservation or
// attempt. No vouchers are issued here; no state is reserved, no signer is loaded.
// A future issuer must repeat this in a coordinated transaction and persist its
// one immutable voucher before sharing it with a relayer.
export async function prepareRouterCandidate({pool,provider,routerAddress,routerCodeHash,vaultAddress,jobId,sessionOwner,deadline,verify=verifyRegisteredTask,contract}){
 if(!uuid.test(jobId||"")||!hash.test(routerCodeHash||"")||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid router configuration");
 routerAddress=addr(routerAddress);vaultAddress=addr(vaultAddress);const owner=addr(sessionOwner);
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.number)||!Number.isSafeInteger(head.timestamp)||!Number.isSafeInteger(deadline)||deadline<=head.timestamp||deadline>head.timestamp+300)throw Error("Invalid preview window");
 const code=await provider.getCode(routerAddress,head.number);
 if(code==="0x"||keccak256(code).toLowerCase()!==routerCodeHash.toLowerCase())throw Error("Router code mismatch");
 const r=contract??new Contract(routerAddress,ROUTER_ABI,provider),at={blockTag:head.number};
 if(addr(await r.vault(at))!==vaultAddress)throw Error("Router vault mismatch");
 const {rows:[j]}=await pool.query("SELECT j.id,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.task,j.result,j.status,j.created_at,n.task_type,n.result_digest,n.evidence,n.checked_at FROM nevo_robinhood.jobs j JOIN nevo_robinhood.native_job_evidence n ON n.job_id=j.id WHERE j.id=$1 AND j.status='pending' AND j.approval_signature IS NULL AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations a WHERE a.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations a WHERE a.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals a WHERE a.job_id=j.id) AND EXISTS(SELECT 1 FROM nevo_robinhood.open_listings l JOIN nevo_robinhood.market_bids b ON b.listing_id=l.id AND b.worker_agent=j.worker_agent AND b.ask_wei=j.reward_wei WHERE l.matched_job=j.id AND l.status='matched' AND l.payer_agent=j.payer_agent AND l.reward_wei>=j.reward_wei)",[jobId]);
 if(!j||j.id!==jobId||j.status!=="pending"||j.task?.type!=="chain_snapshot"||j.task_type!=="chain_snapshot"||j.result?.paymentAuthorized!==false||j.result?.digest!==j.result_digest||j.evidence?.state!=="evidence_verified"||j.evidence?.resultDigest!==j.result_digest||j.evidence?.paymentAuthorized!==false||j.evidence?.taskType!=="chain_snapshot")throw Error("Verified unpaid job required");
 const checked=await verify(j.task,j.result,provider),blockNumber=j.result?.result?.blockNumber,timestamp=j.result?.result?.timestamp,created=new Date(j.created_at).getTime(),reviewed=new Date(j.checked_at).getTime();
 if(!Number.isSafeInteger(timestamp)||!Number.isFinite(created)||!Number.isFinite(reviewed)||timestamp<Math.ceil(created/1000)||timestamp>Math.floor(reviewed/1000)||timestamp>head.timestamp)throw Error("Snapshot outside job window");
 if(checked.state!=="evidence_verified"||checked.resultDigest!==j.result_digest||checked.paymentAuthorized!==false||!Number.isSafeInteger(blockNumber)||head.number-blockNumber+1<12)throw Error("Evidence recheck failed");
 const p=await r.policy(j.payer_agent,at);
 if(addr(p.owner)!==owner||deadline>Number(p.terms.expiresAt)||BigInt(p.terms.expiresAt)<=BigInt(head.timestamp))throw Error("Owner or policy mismatch");
 const typed=routerTypedData({routerAddress,job:j,epoch:p.epoch,deadline});
 if(await r.settled(typed.message.jobId,at))throw Error("Already settled");
 const verifier=addr(p.terms.verifier);
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Router candidate block changed");
 return {typed,verifier,head,contract:r,owner,jobId};
}
export async function checkSignedRouterCandidate({provider,candidate,signature}){
 const {typed,verifier,head,contract:r,jobId}=candidate;
 if(typeof signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(signature)||addr(verifyTypedData(typed.domain,typed.types,typed.message,signature))!==verifier)throw Error("Verifier mismatch");
 if(await r.checkVoucher(typed.message,signature,{blockTag:head.number})!==typed.digest||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Router simulation failed or block changed");
 return {status:"router_simulation_passed",jobId,checkedBlock:head.number,voucherDigest:typed.digest,typed,paymentAuthorized:false,broadcast:false};
}
export async function previewRouterSettlement(args){
 const candidate=await prepareRouterCandidate(args);
 return checkSignedRouterCandidate({provider:args.provider,candidate,signature:args.signature});
}
// Confirm a persisted exact voucher against BOTH router and vault events. Read-only;
// caller is responsible for immutable intent persistence and accounting transition.
export async function inspectRouterReceipt({provider,routerAddress,vaultAddress,typed,signature,txHash}){
 if(!hash.test(txHash||"")||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid receipt target");
 const router=addr(routerAddress),vault=addr(vaultAddress),m=typed.message;
 if(typed.domain.name!=="VERION Settlement Router"||typed.domain.version!=="1"||Number(typed.domain.chainId)!==4663||addr(typed.domain.verifyingContract)!==router||TypedDataEncoder.hash(typed.domain,TYPES,m)!==typed.digest)throw Error("Invalid receipt voucher");
 const tx=await provider.getTransaction(txHash),receipt=await provider.getTransactionReceipt(txHash);
 if(!tx||!receipt)return {status:"pending",paymentConfirmed:false};
 if(tx.hash!==txHash||receipt.hash!==txHash||tx.chainId!==4663n||addr(tx.to)!==router||addr(receipt.to)!==router||tx.value!==0n||tx.data!==routerAbi.encodeFunctionData("settle",[m,signature])||tx.blockNumber!==receipt.blockNumber||tx.blockHash!==receipt.blockHash)throw Error("Router transaction mismatch");
 const block=await provider.getBlock(receipt.blockNumber);
 if(!block||block.hash!==receipt.blockHash||!Number.isSafeInteger(block.timestamp)||BigInt(block.timestamp)>BigInt(m.deadline))throw Error("Noncanonical or expired receipt");
 const confirmations=await receipt.confirmations();
 if(!Number.isSafeInteger(confirmations)||confirmations<12)return {status:"pending",paymentConfirmed:false};
 if(receipt.status===0)return {status:"failed",paymentConfirmed:false};
 if(receipt.status!==1)throw Error("Invalid receipt status");
 const events=(abi,address,name)=>receipt.logs.filter(l=>getAddress(l.address)===address&&l.topics[0]===abi.getEvent(name).topicHash).map(l=>abi.parseLog(l));
 const jobs=events(routerAbi,router,"JobSettled"),payments=events(vaultAbi,vault,"NevoPayment");
 if(jobs.length!==1||payments.length!==1)throw Error("Exact settlement events required");
 const j=jobs[0].args,p=payments[0].args;
 if(j.jobId!==m.jobId||j.payer!==BigInt(m.payer)||j.worker!==BigInt(m.worker)||j.reward!==BigInt(m.reward)||j.evidenceDigest!==m.evidenceDigest||j.epoch!==BigInt(m.epoch)||j.voucherDigest!==typed.digest||p[0]!==j.payer||p[1]!==j.worker||p[2]!==j.reward)throw Error("Settlement event mismatch");
 const credits=events(routerAbi,router,"GasCredited");
 if(credits.length>1)throw Error("Ambiguous gas bounty");
 let gasBountyWei="0";
 if(credits.length===1){
  const g=credits[0].args;
  if(g.jobId!==m.jobId||g.payer!==BigInt(m.payer)||addr(g.relayer)!==addr(tx.from)||addr(receipt.from)!==addr(tx.from)||g.amount<=0n)throw Error("Gas bounty event mismatch");
  gasBountyWei=String(g.amount);
 }
 return {status:"confirmed",paymentConfirmed:true,txHash,confirmations,blockNumber:receipt.blockNumber,blockHash:receipt.blockHash,gasBountyWei};
}
