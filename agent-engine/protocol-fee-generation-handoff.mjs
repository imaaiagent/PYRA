// Disposable handoff integration. Never uses production credentials or signs.
import {readFileSync} from "node:fs";
import {Interface,Transaction} from "ethers";
import {routerTypedData} from "./router-settlement.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {encryptFeeVoucher,decryptFeeVoucher} from "./protocol-fee-verifier-handoff.mjs";
import {reviewStoredGenerationAuthorization} from "./protocol-fee-generation-authorization.mjs";
import {recordGenerationReviewAttempt} from "./protocol-fee-generation-attempt.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
const blocked={paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,status:"generation_handoff_blocked"};
function guard(pool,env,role){
 const url=env.VERION_COORDINATION_TEST_DATABASE_URL;
 if(env.NODE_ENV!=="test"||env.VERION_COORDINATION_TEST_ONLY!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.STANDARD_PRIVY_HANDOFF_ROLE!==role||!url||pool?.options?.connectionString!==url)throw Error("Wrong fixture configuration");
 const u=new URL(url);
 if(!["localhost","127.0.0.1"].includes(u.hostname)||u.pathname!=="/verion_coordination_test")throw Error("Wrong fixture database");
}
async function scope(client,{jobId,owner,now,keyDigest}){
 const r=await reviewStoredGenerationAuthorization({client,jobId,owner,now});
 if(r.status!=="generation_authorization_reviewed_only")throw Error("Authorization unavailable");
 const {rows:[a]}=await client.query("SELECT package FROM nevo_robinhood.protocol_fee_generation_authorizations WHERE job_id=$1",[jobId]);
 const typed=routerTypedData({routerAddress:d.router,job:{id:t.jobId,payer_agent:t.payerAgent,worker_agent:t.workerAgent,reward_wei:t.rewardWei,result_digest:t.evidenceDigest.slice(2)},epoch:r.epoch,deadline:r.deadline});
 if(!a||typed.digest!==r.voucherDigest)throw Error("Voucher scope mismatch");
 return {r,typed,verifier:a.package.consent.verifier,terms:{jobId,proofDigest:r.proofDigest,voucherDigest:r.voucherDigest,keyDigest}};
}
// Accepts only an already-created offline fixture voucher. No signer call.
export async function storeGenerationReviewVoucher({pool,env={},jobId,owner,now,keyDigest,publicKey,verifierSignature}={}){
 let c;
 try{
  guard(pool,env,"verifier");
  if(jobId!==t.jobId||!Number.isSafeInteger(now))return blocked;
  c=await pool.connect();await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const s=await scope(c,{jobId,owner,now,keyDigest});
  if(s.r.deadline-now<=60)throw Error("Insufficient voucher window");
  const packet=encryptFeeVoucher({typed:s.typed,verifier:s.verifier,signature:verifierSignature,publicKey,terms:s.terms});
  await c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_vouchers(job_id,proof_digest,voucher_digest,key_digest,packet,issued_at) VALUES($1,$2,$3,$4,$5,$6)",[jobId,s.terms.proofDigest,s.terms.voucherDigest,keyDigest,packet,now]);
  await c.query("COMMIT");
  return {...blocked,status:"generation_review_voucher_stored",jobId,voucherDigest:s.terms.voucherDigest};
 }catch{if(c)await c.query("ROLLBACK").catch(()=>{});return blocked;}finally{c?.release();}
}
// Packet is loaded from the journal, not from the caller. The signature
// remains local; immutable storage plus the attempt adapter's transaction
// lock ensures a second payment tick cannot record a second attempt.
export async function consumeGenerationReviewVoucher({pool,env={},jobId,owner,now,keyDigest,privateKey,quote,observation}={}){
 let c;
 try{
  guard(pool,env,"payment");
  if(jobId!==t.jobId||!Number.isSafeInteger(now))return blocked;
  c=await pool.connect();await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const s=await scope(c,{jobId,owner,now,keyDigest});
  if(s.r.deadline-now<=35)throw Error("Insufficient execution window");
  const {rows:[v]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_generation_vouchers WHERE job_id=$1",[jobId]);
  if(!v||v.proof_digest!==s.terms.proofDigest||v.voucher_digest!==s.terms.voucherDigest||v.key_digest!==keyDigest||Number(v.issued_at)>now)throw Error("Voucher unavailable");
  const verifierSignature=decryptFeeVoucher({typed:s.typed,verifier:s.verifier,privateKey,terms:s.terms,packet:v.packet});
  if(!quote||Object.keys(quote).sort().join(",")!=="gasLimit,maxFeePerGas,maxPriorityFeePerGas"||!Object.values(quote).every(x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,77})$/.test(x)))throw Error("Invalid fixture quote");
  const unsigned=Transaction.from({type:2,chainId:4663,to:d.routeAddress,data:abi.encodeFunctionData("settleWithFee",[s.typed.message,verifierSignature]),value:BigInt(t.feeWei),nonce:observation.nonce,gasLimit:BigInt(quote.gasLimit),maxFeePerGas:BigInt(quote.maxFeePerGas),maxPriorityFeePerGas:BigInt(quote.maxPriorityFeePerGas),accessList:[]}).unsignedSerialized;
  await c.query("ROLLBACK");c.release();c=null;
  return await recordGenerationReviewAttempt({pool,env,jobId,owner,now,verifierSignature,unsigned,observation});
 }catch{if(c)await c.query("ROLLBACK").catch(()=>{});return blocked;}finally{c?.release();}
}
