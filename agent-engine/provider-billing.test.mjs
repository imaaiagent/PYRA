import test from "node:test";
import assert from "node:assert/strict";
import {compareProviderBilling} from "./provider-billing.mjs";
const base={start:1800000000,end:1800086400,providerTotalUsd:"0.123456789",allocatedBudgetUsd:"0.2",complete:true};
test("compare closed billing window using exact decimal arithmetic",()=>{
 assert.deepEqual(compareProviderBilling(base),{start:base.start,end:base.end,state:"within_budget",providerTotalNanoUsd:"123456789",allocatedBudgetNanoUsd:"200000000",differenceNanoUsd:"76543211",perRequestInvoiceVerified:false,paymentAuthorized:false});
});
test("over budget and incomplete reports never authorize payment",()=>{
 assert.equal(compareProviderBilling({...base,allocatedBudgetUsd:"0.1"}).state,"budget_exceeded");
 assert.equal(compareProviderBilling({...base,complete:false}).state,"incomplete");
 assert.equal(compareProviderBilling({...base,allocatedBudgetUsd:"0.1"}).paymentAuthorized,false);
});
test("reject invalid amounts and time windows",()=>{
 for(const providerTotalUsd of ["-1","1e-3","0.0000000001","NaN",0.1])assert.throws(()=>compareProviderBilling({...base,providerTotalUsd}),/Invalid USD/);
 for(const end of [base.start,base.start+32*86400,Infinity])assert.throws(()=>compareProviderBilling({...base,end}),/Invalid billing window/);
});
