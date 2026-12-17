import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,Transaction,Interface,ZeroHash} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {buildFeeEnforcementCases,reviewFeeEnforcementResponse} from "./protocol-fee-enforcement-review.mjs";
function fixture(){
 const owner=Wallet.createRandom(),gas=Wallet.createRandom(),old=Wallet.createRandom();
 const legacy={walletId:"old-wallet",policyId:"old-policy",signerId:"old-signer",gasWallet:old.address};
 const binding={jobId:"81000000-0000-4000-8000-000000000099",agentId:"2",owner:owner.address,gasWallet:gas.address,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:"10000000000000",feeWei:"20000000000",appId:"app",walletId:"fee-wallet",policyId:"fee-policy",signerId:"fee-signer",policyOwnerId:"admin",policyDigest:"0x"+"11".repeat(32),walletDigest:"0x"+"22".repeat(32)};
 return {binding,legacy,gas,old};
}
test("seven cases are isolated, intrinsic-invalid, exact fee shape and distinct denied mutations",()=>{
 const f=fixture(),cases=buildFeeEnforcementCases(f);
 assert.equal(cases.length,7);assert.equal(cases.filter(c=>c.allow).length,1);
 const base=cases[0].tx;assert.equal(base.value,20000000000n);assert.equal(base.to,d.routeAddress.toLowerCase());
 const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline) voucher,bytes signature)"]);
 const [v,sig]=abi.decodeFunctionData("settleWithFee",base.data);assert.equal(v.jobId,ZeroHash);assert.equal(v.reward,0n);assert.equal(sig,"0x");
 for(const c of cases){assert.equal(c.tx.gasLimit,1n);if(!c.allow)assert.equal(Object.keys(base).filter(k=>base[k]!==c.tx[k]).length,1);}
 assert.throws(()=>buildFeeEnforcementCases({...f,binding:{...f.binding,feeWei:"1"}}));
 assert.throws(()=>buildFeeEnforcementCases({...f,binding:{...f.binding,gasWallet:f.legacy.gasWallet}}));
});
test("denials require explicit policy violation, not auth, funding or server failure",()=>{
 const f=fixture();
 for(const c of buildFeeEnforcementCases(f).filter(x=>!x.allow)){
 const run=(httpStatus,response)=>reviewFeeEnforcementResponse({...f,caseName:c.name,httpStatus,response});
 assert.equal(run(403,{code:"policy_violation"}).status,"policy_denial_shape_verified");
 assert.equal(run(200,{}).status,"unexpected_policy_allow");
 for(const [status,code] of [[401,"invalid_auth"],[400,"insufficient_funds"],[500,"policy_violation"],[403,"other"]])assert.equal(run(status,{code}).status,"inconclusive");
 }
});
test("only exact synthetic response accepted; CI ephemeral keys only, no signed bytes returned",async()=>{
 const f=fixture(),tx=buildFeeEnforcementCases(f)[0].tx;
 const run=(signed_transaction)=>reviewFeeEnforcementResponse({...f,caseName:"exact_fee_shape",httpStatus:200,response:{method:"eth_signTransaction",data:{signed_transaction}}});
 const signed=await f.gas.signTransaction(tx);
 const r=run(signed);assert.equal(r.status,"synthetic_signature_shape_verified");assert.equal(r.providerEnforcementVerified,false);assert.equal(r.paymentAuthorized,false);assert.equal(r.broadcast,false);assert.equal(r.executionReady,false);assert.ok(!JSON.stringify(r).includes(signed));
 assert.equal(run(await f.old.signTransaction(tx)).status,"signed_response_mismatch");
 assert.equal(run(await f.gas.signTransaction({...tx,gasLimit:21000n})).status,"signed_response_mismatch");
 assert.equal(run(Transaction.from(tx).unsignedSerialized).status,"signed_response_mismatch");
 assert.equal(run("0x00").status,"inconclusive");
});
