import {assertLegacyFeeGeneration} from "./protocol-fee-generation-fence.mjs";
import {createPublicKey,createPrivateKey,publicEncrypt,privateDecrypt,createHash,constants} from "node:crypto";
import {getAddress,verifyTypedData,verifyMessage,Wallet} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData,prepareRouterCandidate} from "./router-settlement.mjs";
import {observeFeeRewardBudget} from "./protocol-fee-reward-budget.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {feePilotReleaseMessage} from "./protocol-fee-one-shot-pilot.mjs";
import {readFileSync} from "node:fs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Fee verifier handoff rejected");
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,retryAllowed:false};
const flags=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","ROUTER_RUNTIME_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED","VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED"];
export function inspectFeeHandoffKey(key,expected){
 const publicKey=key.type==="public"?key:createPublicKey(key);
 const digest="0x"+createHash("sha256").update(publicKey.export({format:"der",type:"spki"})).digest("hex");
 if(publicKey.asymmetricKeyType!=="rsa"||publicKey.asymmetricKeyDetails.modulusLength!==3072||publicKey.asymmetricKeyDetails.publicExponent!==65537n||!hash(expected)||digest!==expected)throw deny();
 return publicKey;
}
function scope({jobId,proofDigest,voucherDigest,keyDigest}){
 if(jobId!==target.jobId||![proofDigest,voucherDigest,keyDigest].every(hash))throw deny();
 return Buffer.from(["VERION_FEE_HANDOFF_V1",jobId,proofDigest,voucherDigest,keyDigest].join(":"));
}
const opts=(key,terms)=>({key,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:"sha256",oaepLabel:scope(terms)});
function check(typed,verifier,signature,voucherDigest){
 if(typed.digest!==voucherDigest||!/^0x[0-9a-f]{130}$/i.test(signature||"")||addr(verifyTypedData(typed.domain,typed.types,typed.message,signature))!==addr(verifier))throw deny();
}
export function encryptFeeVoucher({typed,verifier,signature,publicKey,terms}){
 check(typed,verifier,signature,terms.voucherDigest);
 const key=inspectFeeHandoffKey(createPublicKey(publicKey),terms.keyDigest);
 return {version:1,...terms,ciphertext:publicEncrypt(opts(key,terms),Buffer.from(signature.slice(2),"hex")).toString("base64")};
}
export function decryptFeeVoucher({typed,verifier,privateKey,terms,packet}){
 if(packet?.version!==1||Object.keys(packet).sort().join(",")!=="ciphertext,jobId,keyDigest,proofDigest,version,voucherDigest"||Object.keys(terms).some(k=>packet[k]!==terms[k])||typeof packet.ciphertext!=="string")throw deny();
 const key=createPrivateKey(privateKey);inspectFeeHandoffKey(key,terms.keyDigest);
 const bytes=Buffer.from(packet.ciphertext,"base64");if(bytes.length!==384||bytes.toString("base64")!==packet.ciphertext)throw deny();
 const raw=privateDecrypt(opts(key,terms),bytes);
 try{if(raw.length!==65)throw deny();const signature="0x"+raw.toString("hex");check(typed,verifier,signature,terms.voucherDigest);return signature;}finally{raw.fill(0);}
}
// Separate verifier-side candidate. Not connected to startup or CLI.
// Existing fee reservation and owner release required before voucher issuance.
// Output is encrypted for the existing payment-worker RSA key only.
// No provider signing request, ETH transfer, legacy handoff or database write.
export async function issueReviewedFeeHandoff({pool,provider,approval,env={}}={}){
 let c;
 try{
 if(env.VERION_PROTOCOL_FEE_VERIFIER_ENABLED!=="true"||env.VERION_PROTOCOL_FEE_VERIFIER_ACK!=="exact-fee-voucher-handoff-v1"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.STANDARD_PRIVY_HANDOFF_ROLE!=="verifier"||flags.some(k=>env[k]==="true")||env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY||env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET||env.STANDARD_PRIVY_RUNTIME_AUTH_KEY||env.STANDARD_PRIVY_RUNTIME_APP_SECRET||env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY||env.ROUTER_RELAYER_PRIVATE_KEY||env.VERION_PROTOCOL_FEE_TEST_JOB_ID!==target.jobId||!env.ROBINHOOD_DATABASE_URL||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal"||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)return {...closed,status:"disabled"};
 const verifier=new Wallet(env.ROUTER_VERIFIER_PRIVATE_KEY);
 if(addr(verifier.address)!==addr(env.ROUTER_VERIFIER_ADDRESS))throw deny();
 inspectFeeHandoffKey(createPublicKey(env.STANDARD_PRIVY_HANDOFF_PUBLIC_KEY),env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST);
 const a=approval?.terms;
 if(!a||Object.keys(approval).sort().join(",")!=="signature,terms"||addr(verifyMessage(feePilotReleaseMessage(a),approval.signature))!==addr(env.ROUTER_TEST_OWNER))throw deny();
 c=await pool.connect();await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const jobId=target.jobId;
 await assertLegacyFeeGeneration({client:c,jobId});
 const {rows:[j]}=await c.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
 const {rows:[r]}=await c.query("SELECT * FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1",[jobId]);
 const {rows:[attempt]}=await c.query("SELECT job_id FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId]);
 const identity=await readJournaledFeeIdentity({client:c,jobId});
 if(j?.status!=="pending"||j.approval_signature!==null||!r||!identity||attempt||a.proofDigest!==r.proof_digest||a.voucherDigest!==r.voucher_digest||a.maxGasWei!==String(r.max_gas_wei)||a.maxTotalWei!==String(r.max_total_wei)||a.expiresAt>Number(r.deadline)||r.evidence_digest!==target.evidenceDigest||String(r.reward_wei)!==target.rewardWei||String(r.fee_wei)!==target.feeWei||addr(identity.binding.owner)!==addr(env.ROUTER_TEST_OWNER)||addr(r.consent.verifier)!==addr(verifier.address))throw deny();
 const candidate=await prepareRouterCandidate({pool:c,provider,routerAddress:d.router,routerCodeHash:d.routerCodeHash,vaultAddress:d.vault,jobId,sessionOwner:identity.binding.owner,deadline:Number(r.deadline)});
 const now=candidate.head.timestamp;
 if(a.expiresAt<=now||a.expiresAt-now>300||candidate.typed.digest!==r.voucher_digest||addr(candidate.verifier)!==addr(verifier.address)||(await observeFeeRewardBudget({provider,candidate})).status!=="reward_budget_observed")throw deny();
 const proof=verifyProtocolFeeConsent({binding:identity.binding,consent:r.consent,epoch:String(r.epoch),evidenceDigest:r.evidence_digest,feeTerms:r.fee_terms,signature:r.owner_signature,now,env:{VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash,VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury}});
 if(proof.proofDigest!==r.proof_digest)throw deny();
 const tip=await provider.getBlock("latest");
 if(!tip?.hash||tip.timestamp<now||tip.timestamp-now>15||tip.timestamp>=a.expiresAt||(await provider.getBlock(candidate.head.number))?.hash!==candidate.head.hash||await provider.getTransactionCount(identity.binding.gasWallet,"pending")!==a.nonce)throw deny();
 const signature=await verifier.signTypedData(candidate.typed.domain,candidate.typed.types,candidate.typed.message);
 const terms={jobId,proofDigest:r.proof_digest,voucherDigest:r.voucher_digest,keyDigest:env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST};
 const packet=encryptFeeVoucher({typed:candidate.typed,verifier:verifier.address,signature,publicKey:env.STANDARD_PRIVY_HANDOFF_PUBLIC_KEY,terms});
 await c.query("ROLLBACK");return {...closed,status:"fee_voucher_encrypted_for_payment_worker",packet};
 }catch{return {...closed,status:"fee_verifier_handoff_blocked"};}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
