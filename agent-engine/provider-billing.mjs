// Compare an independently retrieved provider billing total with an explicit
// USD budget for the same closed accounting window. No per-request attribution
// is inferred from aggregate bills; no balances or funding gates are modified.
const money=v=>{
 if(typeof v!=="string"||!/^(0|[1-9][0-9]{0,19})(\.[0-9]{1,9})?$/.test(v))throw Error("Invalid USD decimal");
 const [whole,fraction=""]=v.split(".");
 return BigInt(whole)*1000000000n+BigInt(fraction.padEnd(9,"0"));
};
export function compareProviderBilling({start,end,providerTotalUsd,allocatedBudgetUsd,complete=false}){
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end-start>31*86400)throw Error("Invalid billing window");
 const actual=money(providerTotalUsd),budget=money(allocatedBudgetUsd);
 return {start,end,state:complete!==true?"incomplete":actual>budget?"budget_exceeded":"within_budget",providerTotalNanoUsd:actual.toString(),allocatedBudgetNanoUsd:budget.toString(),differenceNanoUsd:(budget-actual).toString(),perRequestInvoiceVerified:false,paymentAuthorized:false};
}
