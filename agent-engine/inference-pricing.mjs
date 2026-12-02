// Explicit server-side quote rates, expressed in wei per million tokens.
// No implicit FX conversion, no provider billing claims, no network calls.
const MILLION=1000000n;
function rate(value){
 if(typeof value!=="string"||!/^[1-9][0-9]{0,77}$/.test(value)||BigInt(value)>=2n**256n)throw Error("Invalid inference rate");
 return BigInt(value);
}
function count(value){
 if(!Number.isSafeInteger(value)||value<0)throw Error("Invalid token count");
 return BigInt(value);
}
export function inferenceQuote({inputTokens,outputTokens,inputRateWei,outputRateWei}){
 const total=count(inputTokens)*rate(inputRateWei)+count(outputTokens)*rate(outputRateWei);
 const amount=(total+MILLION-1n)/MILLION;
 if(amount>=2n**256n)throw Error("Inference quote overflow");
 return {costWei:amount.toString(),basis:"configured_token_tariff",providerInvoiceVerified:false};
}
export function reservationQuote({maxInputTokens,maxOutputTokens,inputRateWei,outputRateWei}){
 if(!Number.isSafeInteger(maxInputTokens)||maxInputTokens<1||!Number.isSafeInteger(maxOutputTokens)||maxOutputTokens<1)throw Error("Invalid token budget");
 return inferenceQuote({inputTokens:maxInputTokens,outputTokens:maxOutputTokens,inputRateWei,outputRateWei});
}
