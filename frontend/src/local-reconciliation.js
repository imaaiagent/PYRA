// Browser-assisted verification only: never creates a payment, approval or wallet prompt.
const hashPattern=/^0x[0-9a-f]{64}$/i;
const addressPattern=/^0x[0-9a-f]{40}$/i;
export const MAX_RECONCILE_CHECKS=6;
export const RECONCILE_DELAY_MS=15000;
export function existingPaymentHash(record,jobId,owner){
 if(!record?.prepared||record.prompted!==true||record.paymentConfirmed!==false||record.approval?.jobId!==jobId||!addressPattern.test(owner||"")||record.approval?.owner?.toLowerCase()!==owner.toLowerCase()||!hashPattern.test(record.hash||""))return null;
 return record.hash.toLowerCase();
}
export function shouldCheckAgain(result,checks){
 return Number.isInteger(checks)&&checks>0&&checks<MAX_RECONCILE_CHECKS&&result?.paymentConfirmed===false&&["pending","nonce_pending"].includes(result.status);
}
