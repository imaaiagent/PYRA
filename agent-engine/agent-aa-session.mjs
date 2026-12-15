import {Interface,getAddress,keccak256,TypedDataEncoder,verifyTypedData,ZeroAddress} from "ethers";
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw Error("Zero address");return a;};
const hash=x=>{if(typeof x!=="string"||!/^0x[0-9a-f]{64}$/i.test(x))throw Error("Invalid hash");return x.toLowerCase();};
const uint=x=>{if(typeof x!=="string"||! /^(0|[1-9][0-9]*)$/.test(x)||BigInt(x)>=2n**256n)throw Error("Invalid amount");return BigInt(x);};
const settlement=new Interface(["function settle(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest)"]);
// Proposed V2 settlement call schema. No deployed target is assumed.
const TYPES={SessionGrant:[{name:"sessionKey",type:"address"},{name:"target",type:"address"},{name:"targetCodeHash",type:"bytes32"},{name:"payer",type:"uint256"},{name:"maxReward",type:"uint256"},{name:"totalReward",type:"uint256"},{name:"maxGas",type:"uint256"},{name:"totalGas",type:"uint256"},{name:"recipientRoot",type:"bytes32"},{name:"expiresAt",type:"uint256"},{name:"epoch",type:"uint256"}]};
export function buildSessionGrant({account,owner,sessionKey,target,targetCodeHash,payer,maxReward,totalReward,maxGas,totalGas,recipientRoot,expiresAt,epoch,now}){
 account=addr(account);owner=addr(owner);sessionKey=addr(sessionKey);target=addr(target);
 if(new Set([account,owner,sessionKey,target]).size!==4)throw Error("Distinct roles required");
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>604800)throw Error("Invalid session expiry");
 if(uint(payer)===0n||uint(maxReward)===0n||uint(maxGas)===0n||uint(totalReward)<uint(maxReward)||uint(totalGas)<uint(maxGas)||uint(epoch)===0n)throw Error("Invalid session limits");
 const message={sessionKey,target,targetCodeHash:hash(targetCodeHash),payer,maxReward,totalReward,maxGas,totalGas,recipientRoot:hash(recipientRoot),expiresAt:String(expiresAt),epoch};
 const domain={name:"VERION Agent Session",version:"1",chainId:4663,verifyingContract:account};
 return {owner,domain,types:TYPES,message,digest:TypedDataEncoder.hash(domain,TYPES,message),paymentAuthorized:false};
}
export function verifySessionConsent(grant,signature){return addr(verifyTypedData(grant.domain,TYPES,grant.message,signature))===addr(grant.owner);}
export function reviewSessionCall({grant,call,now,currentEpoch,spentReward,spentGas,maximumGas,expectedJob,approvedRecipients}){
 const g=grant.message;
 if(!Number.isSafeInteger(now)||BigInt(now)>=uint(g.expiresAt)||String(currentEpoch)!==g.epoch)return {status:"session_inactive"};
 if(addr(call.to)!==g.target||hash(call.targetCodeHash)!==g.targetCodeHash||uint(call.value)!==0n)return {status:"target_denied"};
 let decoded;try{decoded=settlement.parseTransaction({data:call.data});}catch{return {status:"call_denied"};}
 if(!decoded||decoded.name!=="settle")return {status:"call_denied"};
 const [job,payer,worker,reward,evidence]=decoded.args;
 if(job!==hash(expectedJob.jobId)||evidence!==hash(expectedJob.evidenceDigest)||payer!==uint(g.payer)||payer!==uint(expectedJob.payer)||worker!==uint(expectedJob.worker)||reward!==uint(expectedJob.reward)||!approvedRecipients.includes(String(worker))||worker===payer||reward===0n)return {status:"job_denied"};
 // Recipient list must match the owner-signed commitment, not merely caller input.
 const ids=approvedRecipients.map(uint);if(ids.length===0||ids.length>32||ids.some((x,i)=>x===0n||(i>0&&x<=ids[i-1])))return {status:"recipient_set_denied"};
 const packed="0x"+ids.map(x=>x.toString(16).padStart(64,"0")).join("");
 if(keccak256(packed)!==g.recipientRoot)return {status:"recipient_set_denied"};
 const fee=uint(maximumGas);
 if(fee===0n||reward>uint(g.maxReward)||uint(spentReward)+reward>uint(g.totalReward)||fee>uint(g.maxGas)||uint(spentGas)+fee>uint(g.totalGas))return {status:"budget_denied"};
 return {status:"review_passed",paymentAuthorized:false,broadcast:false};
}
