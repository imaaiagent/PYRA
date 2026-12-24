import test from "node:test";
import assert from "node:assert/strict";
import {validatedPaymentSetup,feeObservationFresh} from "./src/payment-setup.js";
const owner="0x"+"11".repeat(20),address="0x"+"22".repeat(20),now=Date.parse("2026-12-24T08:00:00Z"),at=new Date(now-2000).toISOString();
const o={scope:"historical_job_wallet_balances_only",chainId:4663,status:"observed",observedAt:at,blockNumber:123,blockHash:"0x"+"ab".repeat(32),blockTimestamp:at,reviewedWalletCount:1,omittedWalletCount:0,wallets:[{address,jobReviewCount:1,accountType:"eoa",balanceWei:"123",status:"observed"}],activeJobSelected:false,exactFeeQuoteAvailable:false,signerVerified:false,paymentAuthorized:false,broadcast:false};
const data={status:"payment_setup_review_only",agentId:"2",owner,ownershipVerified:true,settlementPaused:true,paymentAuthorized:false,broadcast:false,retryAllowed:false,provisioningEnabled:false,executionReady:false,providerEnforcementVerified:false,spendingPolicyVerified:false,legacyWalletStatus:"historical_review_recorded",feeWalletStatus:"historical_job_review_recorded",historicalJobReviews:1,feeWalletObservation:o};
test("historical fee wallet balances are scoped and never authorize execution",()=>{
 assert.equal(validatedPaymentSetup(data,"2",owner),data);
 for(const patch of [{owner:address},{agentId:"3"},{settlementPaused:false},{paymentAuthorized:true},{executionReady:true},{providerEnforcementVerified:true},{spendingPolicyVerified:true}])assert.throws(()=>validatedPaymentSetup({...data,...patch},"2",owner));
 for(const patch of [{signerVerified:true},{activeJobSelected:true},{exactFeeQuoteAvailable:true},{broadcast:true},{wallets:[{...o.wallets[0],address:owner}]},{wallets:[{...o.wallets[0],balanceWei:"-1"}]},{reviewedWalletCount:2}])assert.throws(()=>validatedPaymentSetup({...data,feeWalletObservation:{...o,...patch}},"2",owner));
});
test("missing and stale balances never become inferred zero or funding readiness",()=>{
 const partial={...o,status:"partial",wallets:[{...o.wallets[0],accountType:"unavailable",balanceWei:null,status:"unavailable"}]};
 assert.equal(validatedPaymentSetup({...data,feeWalletObservation:partial},"2",owner).feeWalletObservation.wallets[0].balanceWei,null);
 assert.equal(feeObservationFresh(o,now),true);assert.equal(feeObservationFresh(o,now+90000),false);assert.equal(feeObservationFresh({...o,blockTimestamp:new Date(now-601000).toISOString()},now),false);
});
