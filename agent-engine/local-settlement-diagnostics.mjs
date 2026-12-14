// Diagnostics only: missing transactions are never proof that retry is safe.
export async function classifyMissingLocalTransaction({provider,operator,nonce,hash}){
 const [receipt,latest,pending]=await Promise.all([provider.getTransactionReceipt(hash),provider.getTransactionCount(operator,"latest"),provider.getTransactionCount(operator,"pending")]);
 if(!Number.isSafeInteger(latest)||!Number.isSafeInteger(pending)||latest<0||pending<latest)throw Error("Invalid nonce observation");
 const n=BigInt(nonce);
 if(n<0n)throw Error("Invalid reserved nonce");
 return {status:receipt?"receipt_only":BigInt(latest)>n?"nonce_consumed":BigInt(pending)>n?"nonce_pending":"not_found",paymentConfirmed:false,retryAuthorized:false,latestNonce:latest,pendingNonce:pending,reservedNonce:String(n)};
}
