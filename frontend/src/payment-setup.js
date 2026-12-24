export const labels={not_recorded:"Not configured",historical_review_recorded:"Previous identity review recorded",legacy_identity_requires_review:"Existing identity needs review",historical_job_review_recorded:"Previous job wallet review recorded"};
const address=v=>typeof v==="string"&&/^0x[0-9a-f]{40}$/.test(v)&&!/^0x0{40}$/.test(v);
const amount=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(v)&&BigInt(v)<2n**256n;
const time=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=50;
export function validatedPaymentSetup(data,agentId,owner){
 const flags=["paymentAuthorized","broadcast","retryAllowed","provisioningEnabled","executionReady","providerEnforcementVerified","spendingPolicyVerified"];
 if(data?.status!=="payment_setup_review_only"||String(data.agentId)!==String(agentId)||!address(data.owner)||data.owner!==String(owner).toLowerCase()||data.ownershipVerified!==true||data.settlementPaused!==true||flags.some(k=>data[k]!==false)||!Object.hasOwn(labels,data.legacyWalletStatus)||!Object.hasOwn(labels,data.feeWalletStatus)||!count(data.historicalJobReviews))throw Error("Payment setup review unavailable.");
 const o=data.feeWalletObservation;
 if(o?.scope!=="historical_job_wallet_balances_only"||o.chainId!==4663||!["not_recorded","observed","partial"].includes(o.status)||["activeJobSelected","exactFeeQuoteAvailable","signerVerified","paymentAuthorized","broadcast"].some(k=>o[k]!==false)||!Number.isSafeInteger(o.blockNumber)||o.blockNumber<0||!/^0x[0-9a-f]{64}$/i.test(o.blockHash??"")||time(o.observedAt)===null||time(o.blockTimestamp)===null||!count(o.reviewedWalletCount)||!count(o.omittedWalletCount)||!Array.isArray(o.wallets)||o.wallets.length>5||o.wallets.length+o.omittedWalletCount!==o.reviewedWalletCount||o.reviewedWalletCount>data.historicalJobReviews||o.wallets.length!==Math.min(5,o.reviewedWalletCount))throw Error("Fee wallet observation unavailable.");
 const seen=new Set();let reviews=0;
 for(const w of o.wallets){
  if(!address(w?.address)||w.address===data.owner||seen.has(w.address)||!count(w.jobReviewCount)||w.jobReviewCount===0||!(w.status==="observed"&&["eoa","contract","delegated"].includes(w.accountType)&&amount(w.balanceWei)||w.status==="unavailable"&&w.accountType==="unavailable"&&w.balanceWei===null))throw Error("Invalid fee wallet observation.");
  seen.add(w.address);reviews+=w.jobReviewCount;
 }
 if(reviews>data.historicalJobReviews||(!o.omittedWalletCount&&reviews!==data.historicalJobReviews)||o.status!==(o.wallets.length===0?"not_recorded":o.wallets.every(w=>w.status==="observed")?"observed":"partial")||(data.historicalJobReviews===0)!==(data.feeWalletStatus==="not_recorded"))throw Error("Inconsistent fee wallet observation.");
 return data;
}
export function feeObservationFresh(o,now=Date.now()){
 const at=time(o?.observedAt),block=time(o?.blockTimestamp);
 return at!==null&&block!==null&&at<=now+60000&&block<=now+60000&&now-at<=90000&&now-block<=600000;
}
