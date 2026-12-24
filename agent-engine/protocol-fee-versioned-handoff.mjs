// Test database integration only. Offline voucher verification, encrypted
// storage and exact unsigned envelope review. No provider, transaction signing,
// broadcast or production worker imports that are called for execution.
import {readFileSync} from "node:fs";
import {Interface,Transaction,keccak256} from "ethers";
import {verifyFeeOperatorPackage} from "./protocol-fee-operator.mjs";
import {verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {verifyFeePilotRelease} from "./protocol-fee-one-shot-pilot.mjs";
import {reviewProtocolFeeEnvelope} from "./protocol-fee-consent.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {encryptFeeVoucher,decryptFeeVoucher} from "./protocol-fee-verifier-handoff.mjs";
import {assertGenerationNoExecution} from "./protocol-fee-generation-live-scope.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false};
const deny=()=>Error("Versioned handoff fixture blocked");
async function scope({client,env,jobId,owner,now,generation,keyDigest,role}){
 if(jobId!==t.jobId||!Number.isSafeInteger(now)||!Number.isSafeInteger(generation)||generation<3||env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_GENERATION_WORKER_ENABLED==="true"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED==="true"||env.STANDARD_PRIVY_HANDOFF_ROLE!==role)throw deny();
 const {rows:[db]}=await client.query("SELECT current_database() AS name");if(db?.name!=="verion_coordination_test")throw deny();
 await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await assertGenerationNoExecution(client);
 const {rows:[attempt]}=await client.query("SELECT job_id FROM nevo_robinhood.protocol_fee_versioned_attempts WHERE job_id=$1",[jobId]);if(attempt)throw deny();
 const {rows:[a]}=await client.query("SELECT * FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=$1",[jobId]);
 if(a?.generation!==generation||Number(a.verified_at)>now||Number(a.deadline)-now<=35)throw deny();
 const pkg=a.package;
 for(const time of [Number(a.verified_at),now]){
  const r=verifyFeeOperatorPackage({pkg,owner,now:time});if(r.jobId!==jobId||r.proofDigest!==a.proof_digest||r.voucherDigest!==a.voucher_digest||r.deadline!==Number(a.deadline))throw deny();
 }
 const typed=routerTypedData({routerAddress:d.router,job:{id:jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch:pkg.epoch,deadline:pkg.deadline});
 if(typed.digest!==a.voucher_digest)throw deny();
 return {a,pkg,typed,terms:{jobId,proofDigest:a.proof_digest,voucherDigest:a.voucher_digest,keyDigest}};
}
// The caller owns a disposable transaction. A real release will need
// server-derived canonical state and signer role separation.
export async function storeVersionedVoucherFixture(args={}){
 const s=await scope({...args,role:"verifier"});
 if(s.pkg.deadline-args.now<=60)throw deny();
 const packet=encryptFeeVoucher({typed:s.typed,verifier:s.pkg.consent.verifier,signature:args.verifierSignature,publicKey:args.publicKey,terms:s.terms});
 await args.client.query("INSERT INTO nevo_robinhood.protocol_fee_versioned_vouchers(job_id,generation,proof_digest,voucher_digest,key_digest,packet,issued_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[args.jobId,args.generation,s.terms.proofDigest,s.terms.voucherDigest,args.keyDigest,packet,args.now]);
 return {...closed,status:"versioned_voucher_fixture_stored",generation:args.generation};
}
export async function recordVersionedAttemptFixture(args={}){
 const s=await scope({...args,role:"payment"}),{pkg,typed,terms}=s,o=args.observation,q=args.quote,now=args.now;
 if(o?.fixture!==true||o.now!==now||o.epoch!==pkg.epoch||o.nonce!==pkg.approval.terms.nonce||!q||Object.keys(q).sort().join(",")!=="gasLimit,maxFeePerGas,maxPriorityFeePerGas"||!Object.values(q).every(x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(x)))throw deny();
 const {rows:[v]}=await args.client.query("SELECT * FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=$1 AND generation=$2",[args.jobId,args.generation]);
 if(!v||v.proof_digest!==terms.proofDigest||v.voucher_digest!==terms.voucherDigest||v.key_digest!==args.keyDigest||Number(v.issued_at)>now)throw deny();
 const verifierSignature=decryptFeeVoucher({typed,verifier:pkg.consent.verifier,privateKey:args.privateKey,terms,packet:v.packet});
 const identity=verifyFeeWalletReview({binding:pkg.ownerReview.binding,legacy:pkg.ownerReview.legacy,expiresAt:pkg.ownerReview.expiresAt,signature:pkg.ownerReview.signature,now});
 if(o.feeWalletReviewDigest!==identity.reviewDigest||o.policyDigest!==identity.binding.policyDigest||o.walletDigest!==identity.binding.walletDigest)throw deny();
 const unsigned=Transaction.from({type:2,chainId:4663,to:d.routeAddress,data:abi.encodeFunctionData("settleWithFee",[typed.message,verifierSignature]),value:BigInt(t.feeWei),nonce:o.nonce,gasLimit:BigInt(q.gasLimit),maxFeePerGas:BigInt(q.maxFeePerGas),maxPriorityFeePerGas:BigInt(q.maxPriorityFeePerGas),accessList:[]}).unsignedSerialized;
 const r=reviewProtocolFeeEnvelope({authorization:{binding:identity.binding,consent:pkg.consent,epoch:pkg.epoch,evidenceDigest:pkg.evidenceDigest,feeTerms:pkg.feeTerms,signature:pkg.ownerSignature,now,env:{VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash}},verifierSignature,deadline:pkg.deadline,unsigned,observation:o});
 if(r.proofDigest!==terms.proofDigest||!verifyFeePilotRelease({approval:pkg.approval,owner:args.owner,now,reviewed:{...r,voucherDigest:terms.voucherDigest,privateEnvelope:{deadline:pkg.deadline,observation:o,ownerGasCapWei:pkg.consent.maxGasWei,ownerTotalCapWei:pkg.feeTerms.maxTotalWei}}}))throw deny();
 const digest=keccak256(unsigned);
 await args.client.query("INSERT INTO nevo_robinhood.protocol_fee_versioned_attempts(job_id,generation,proof_digest,voucher_digest,envelope_digest,gas_wallet,nonce,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[args.jobId,args.generation,terms.proofDigest,terms.voucherDigest,digest,identity.binding.gasWallet,o.nonce,r.maximumNetworkFeeWei,r.feeWei,now]);
 return {...closed,status:"versioned_attempt_fixture_recorded",generation:args.generation,envelopeDigest:digest};
}
