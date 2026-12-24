import test from "node:test";
import assert from "node:assert/strict";
import {observeReviewedFeeWallets} from "./fee-wallet-readonly-observation.mjs";
const owner="0x"+"11".repeat(20),wallet="0x"+"22".repeat(20),other="0x"+"33".repeat(20),agentId="2";
const now=Date.parse("2026-12-24T08:00:00Z"),head={number:123,hash:"0x"+"ab".repeat(32),timestamp:now/1000-2};
const review=(jobId,gasWallet=wallet,patch={})=>({binding:{jobId,agentId,owner,gasWallet,provider:"privy",state:"identity_reviewed",...patch}});
const fixture=(feeReviews,extra={})=>{const calls=[];return {calls,params:{owner,agentId,head,feeReviews,clock:()=>now,provider:{getCode:async(a,b)=>{calls.push(["code",a,b]);return "0x";},getBalance:async(a,b)=>{calls.push(["balance",a,b]);return 123n;},getBlock:async b=>{calls.push(["block",b]);return head;},...extra}}};};
test("historical identities are deduplicated, block pinned and never authorize spending",async()=>{
 const {calls,params}=fixture([review("a"),review("b"),review("c",other)]);const v=await observeReviewedFeeWallets(params);
 assert.equal(v.reviewedWalletCount,2);assert.equal(v.wallets[0].jobReviewCount,2);assert.equal(v.wallets[0].balanceWei,"123");assert.equal(v.wallets[0].accountType,"eoa");
 assert.equal(v.status,"observed");for(const k of ["activeJobSelected","exactFeeQuoteAvailable","signerVerified","paymentAuthorized","broadcast"])assert.equal(v[k],false);
 assert.deepEqual(calls.filter(c=>c[0]==="balance"),[["balance",wallet,123],["balance",other,123]]);
});
test("no identity or failed RPC never pretends the balance is zero",async()=>{
 const empty=await observeReviewedFeeWallets(fixture([]).params);assert.equal(empty.status,"not_recorded");assert.deepEqual(empty.wallets,[]);
 const v=await observeReviewedFeeWallets(fixture([review("a")],{getBalance:async()=>{throw Error("unavailable");}}).params);
 assert.equal(v.status,"partial");assert.equal(v.wallets[0].balanceWei,null);assert.equal(v.wallets[0].status,"unavailable");
 const nonEOA=await observeReviewedFeeWallets(fixture([review("a")],{getCode:async()=>"0x6000"}).params);assert.equal(nonEOA.wallets[0].accountType,"contract");assert.equal(nonEOA.signerVerified,false);
});
test("wallet lookups are bounded and invalid ownership and reorg fail closed",async()=>{
 const reviews=Array.from({length:7},(_,i)=>review(String(i),"0x"+(100+i).toString(16).padStart(40,"0")));
 const v=await observeReviewedFeeWallets(fixture(reviews).params);assert.equal(v.reviewedWalletCount,7);assert.equal(v.wallets.length,5);assert.equal(v.omittedWalletCount,2);
 for(const rows of [[review("a",owner)],[review("a",wallet,{owner:other})],[review("a",wallet,{agentId:"3"})],[review("a"),review("a")]])await assert.rejects(observeReviewedFeeWallets(fixture(rows).params),/scope/);
 await assert.rejects(observeReviewedFeeWallets(fixture([review("a")],{getBlock:async()=>({...head,hash:"0x"+"cd".repeat(32)})}).params),/block changed/);
});
