// Public chain observations of already owner-verified historical fee identities.
// No provider API, signing, provisioning, policy changes, or storage.
const addr=v=>typeof v==="string"&&/^0x[0-9a-f]{40}$/i.test(v)&&!/^0x0{40}$/i.test(v)?v.toLowerCase():null;
const uint=v=>typeof v==="bigint"&&v>=0n&&v<2n**256n;
const kind=v=>typeof v!=="string"||!/^0x(?:[0-9a-f]{2})*$/i.test(v)?"unavailable":v==="0x"?"eoa":/^0xef0100[0-9a-f]{40}$/i.test(v)?"delegated":"contract";
const limit=5;
export async function observeReviewedFeeWallets({provider,head,feeReviews,owner,agentId,clock=Date.now}){
 if(!head||!Number.isSafeInteger(head.number)||head.number<0||!/^0x[0-9a-f]{64}$/i.test(head.hash??"")||!Number.isSafeInteger(head.timestamp)||head.timestamp<=0||!Array.isArray(feeReviews)||feeReviews.length>50||!addr(owner))throw Error("Fee review scope unavailable");
 const grouped=new Map(),seen=new Set();
 for(const {binding:b} of feeReviews){
  const wallet=addr(b?.gasWallet);
  if(!wallet||wallet===addr(owner)||b.agentId!==agentId||addr(b.owner)!==addr(owner)||b.provider!=="privy"||b.state!=="identity_reviewed"||typeof b.jobId!=="string"||!b.jobId||seen.has(b.jobId))throw Error("Invalid reviewed fee wallet scope");
  seen.add(b.jobId);grouped.set(wallet,(grouped.get(wallet)??0)+1);
 }
 const selected=[...grouped.entries()].sort(([a],[b])=>a.localeCompare(b)).slice(0,limit);
 const wallets=await Promise.all(selected.map(async ([address,jobReviewCount])=>{
  try{
   const [code,balance]=await Promise.all([provider.getCode(address,head.number),provider.getBalance(address,head.number)]);
   const accountType=kind(code);
   if(accountType==="unavailable"||!uint(balance))throw Error("Invalid wallet observation");
   return {address,jobReviewCount,accountType,balanceWei:balance.toString(),status:"observed"};
  }catch{return {address,jobReviewCount,accountType:"unavailable",balanceWei:null,status:"unavailable"};}
 }));
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Fee wallet observation block changed");
 const status=!wallets.length?"not_recorded":wallets.every(x=>x.status==="observed")?"observed":"partial";
 return {scope:"historical_job_wallet_balances_only",status,chainId:4663,observedAt:new Date(clock()).toISOString(),blockNumber:head.number,blockHash:head.hash,blockTimestamp:new Date(head.timestamp*1000).toISOString(),reviewedWalletCount:grouped.size,omittedWalletCount:grouped.size-wallets.length,wallets,activeJobSelected:false,exactFeeQuoteAvailable:false,signerVerified:false,paymentAuthorized:false,broadcast:false};
}
