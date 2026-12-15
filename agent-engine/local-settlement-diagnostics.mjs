// Diagnostics only: missing transactions are never proof that retry is safe.
export async function classifyMissingLocalTransaction({provider,operator,nonce,hash}){
 const [receipt,latest,pending]=await Promise.all([provider.getTransactionReceipt(hash),provider.getTransactionCount(operator,"latest"),provider.getTransactionCount(operator,"pending")]);
 if(!Number.isSafeInteger(latest)||!Number.isSafeInteger(pending)||latest<0||pending<latest)throw Error("Invalid nonce observation");
 const n=BigInt(nonce);
 if(n<0n)throw Error("Invalid reserved nonce");
 return {status:receipt?"receipt_only":BigInt(latest)>n?"nonce_consumed":BigInt(pending)>n?"nonce_pending":"not_found",paymentConfirmed:false,retryAuthorized:false,latestNonce:latest,pendingNonce:pending,reservedNonce:String(n)};
}

// Never expose raw provider errors, SQL, credentials, or stack traces.
const safeLocalErrors=new Set(["Insufficient operator gas","Current owner consent required","Existing local attempt; reconcile before retrying","Local pilot disabled or job not selected","Invalid pilot parameters","Invalid transaction hash","Owner required","Attempt already bound to another transaction","Local job binding mismatch","Invalid nonce observation","Invalid reserved nonce","Local nonce mismatch","Invalid local settlement attempt","Wrong chain","Local transaction binding mismatch","Local gas cap exceeded","Local receipt binding mismatch","Local receipt outside authorized canonical window","Unknown receipt status","Exact payment event required","Payment intent already exists","Local completion transition failed"]);
export function localSettlementError(error){
 if(safeLocalErrors.has(error?.message))return error.message;
 if(["NETWORK_ERROR","TIMEOUT","SERVER_ERROR","BAD_DATA"].includes(error?.code))return "Chain RPC verification unavailable";
 return "Local settlement unavailable or rejected. Verify consent, gas, job and transaction status before retrying.";
}
