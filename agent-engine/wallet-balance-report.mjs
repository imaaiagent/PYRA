import {createHash} from "node:crypto";

export const WALLET_BALANCE_TASK="wallet_balance_report";
const CHAIN_ID=99901;
const MAX_SPAN=5000;
const CONFIRMATIONS=12;
const hashPattern=/^0x[0-9a-f]{64}$/i;
const exact=(obj,keys)=>obj!==null&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).sort().join(",")===[...keys].sort().join(",");
const digest=result=>createHash("sha256").update(JSON.stringify(result)).digest("hex");
const safeBlock=n=>Number.isSafeInteger(n)&&n>=1;

export function normalizeWalletBalanceTask(task){
 if(!exact(task,["type","address","fromBlock","toBlock"])||task.type!==WALLET_BALANCE_TASK||
    typeof task.address!=="string"||!/^0x[0-9a-f]{40}$/i.test(task.address)||
    !safeBlock(task.fromBlock)||!safeBlock(task.toBlock)||task.toBlock<=task.fromBlock||
    task.toBlock-task.fromBlock>MAX_SPAN)throw Error("Invalid wallet balance task");
 return {type:WALLET_BALANCE_TASK,address:task.address.toLowerCase(),fromBlock:task.fromBlock,toBlock:task.toBlock};
}

async function confirmedBlock(provider,number){
 const block=await provider.getBlock(number);
 if(!block||block.number!==number||typeof block.hash!=="string"||!hashPattern.test(block.hash)||
    !Number.isSafeInteger(block.timestamp)||block.timestamp<1)throw Error("Canonical block unavailable");
 return {number,hash:block.hash.toLowerCase(),timestamp:block.timestamp};
}
async function balanceAt(provider,address,number){
 const balance=await provider.getBalance(address,number);
 if(typeof balance!=="bigint"||balance<0n||balance>=2n**256n)throw Error("Invalid historical balance");
 return balance;
}

// Read-only task. Explicit historical blocks make reports reproducible.
// No private keys, transaction submission, job creation, approval or payment.
export async function executeWalletBalanceReport(task,provider){
 const normalized=normalizeWalletBalanceTask(task);
 if((await provider.getNetwork()).chainId!==BigInt(CHAIN_ID))throw Error("Wrong chain");
 const latest=await provider.getBlockNumber();
 if(!safeBlock(latest)||latest-normalized.toBlock+1<CONFIRMATIONS)throw Error("Insufficient confirmations");
 const before=await confirmedBlock(provider,normalized.fromBlock);
 const after=await confirmedBlock(provider,normalized.toBlock);
 const [start,end]=await Promise.all([balanceAt(provider,normalized.address,before.number),balanceAt(provider,normalized.address,after.number)]);
 const [beforeAgain,afterAgain]=await Promise.all([confirmedBlock(provider,before.number),confirmedBlock(provider,after.number)]);
 if(beforeAgain.hash!==before.hash||afterAgain.hash!==after.hash||beforeAgain.timestamp!==before.timestamp||afterAgain.timestamp!==after.timestamp)throw Error("Canonical block changed");
 const result={...normalized,chainId:CHAIN_ID,fromBlockHash:before.hash,toBlockHash:after.hash,fromTimestamp:before.timestamp,toTimestamp:after.timestamp,startBalanceWei:String(start),endBalanceWei:String(end),netChangeWei:String(end-start)};
 return {result,digest:digest(result),paymentAuthorized:false};
}

// Re-read canonical data independently rather than trusting a worker digest.
export async function verifyWalletBalanceReport(task,submitted,provider){
 if(!exact(submitted,["result","digest","paymentAuthorized"])||submitted.paymentAuthorized!==false||typeof submitted.digest!=="string")throw Error("Invalid report envelope");
 const expected=await executeWalletBalanceReport(task,provider);
 if(!exact(submitted.result,Object.keys(expected.result))||submitted.digest!==expected.digest||
    Object.keys(expected.result).some(k=>submitted.result[k]!==expected.result[k]))throw Error("Wallet report evidence mismatch");
 return {state:"evidence_verified",taskType:WALLET_BALANCE_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
