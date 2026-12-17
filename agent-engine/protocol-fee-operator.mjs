import {open} from "node:fs/promises";
import {constants} from "node:fs";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {JsonRpcProvider,getAddress,verifyMessage} from "ethers";
import pg from "pg";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {verifyFeeWalletReview} from "./protocol-fee-wallet-binding.mjs";
import {verifyProtocolFeeConsent} from "./protocol-fee-consent.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {feePilotReleaseMessage,executeOneShotFeePilot} from "./protocol-fee-one-shot-pilot.mjs";
import {reserveReviewedFeeJob} from "./protocol-fee-reservation.mjs";
import {issueReviewedFeeHandoff,decryptFeeVoucher} from "./protocol-fee-verifier-handoff.mjs";
import {reconcileJournaledFeeAccounting} from "./protocol-fee-accounting.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Fee operator command blocked");
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false};
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const fields=(x,keys)=>x&&Object.keys(x).sort().join(",")===keys;
const flags=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED","VERION_PROTOCOL_FEE_VERIFIER_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED","VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED"];
const routeEnv={VERION_PROTOCOL_FEE_ROUTE_ADDRESS:d.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:d.routeCodeHash,VERION_PROTOCOL_TREASURY_ADDRESS:d.treasury};
// Pure package validation. Owner signatures are verified, never manufactured.
// This function grants no authority to mutate a database or spend funds.
export function verifyFeeOperatorPackage({pkg,owner,now}={}){
 if(!fields(pkg,"approval,consent,deadline,epoch,evidenceDigest,feeTerms,ownerReview,ownerSignature")||!fields(pkg.ownerReview,"binding,expiresAt,legacy,signature")||!fields(pkg.approval,"signature,terms"))throw deny();
 const {ownerReview:o,consent:c,feeTerms:f,epoch,evidenceDigest,deadline,ownerSignature,approval}=pkg,a=approval.terms;
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(deadline)||deadline<=now||deadline-now>300||o.expiresAt!==deadline||c.expiresAt!==deadline||a.expiresAt!==deadline||c.jobId!==target.jobId||c.payer!==target.payerAgent||c.worker!==target.workerAgent||c.rewardWei!==target.rewardWei||c.maxGasWei!=="10000000000000"||f.maxTotalWei!=="20020000000000"||f.feeWei!==target.feeWei||evidenceDigest!==target.evidenceDigest||a.nonce!==0||a.maxGasWei!==c.maxGasWei||a.maxTotalWei!==f.maxTotalWei)throw deny();
 const {binding}=verifyFeeWalletReview({binding:o.binding,legacy:o.legacy,expiresAt:o.expiresAt,signature:o.signature,now});
 if(addr(binding.owner)!==addr(owner)||binding.jobId!==target.jobId||binding.agentId!==target.payerAgent||binding.gasWallet!==addr(target.feeWalletAddress)||binding.walletId!=="qqc98bqwoawn60bpp44dd3v0"||binding.policyId!=="bh3pwdxt5thtew4k8jjvk697"||binding.signerId!=="f1ojsx51vsmz3tfzyk7spy5k")throw deny();
 const proof=verifyProtocolFeeConsent({binding,consent:c,epoch,evidenceDigest,feeTerms:f,signature:ownerSignature,now,env:routeEnv});
 const typed=routerTypedData({routerAddress:d.router,job:{id:target.jobId,payer_agent:target.payerAgent,worker_agent:target.workerAgent,reward_wei:target.rewardWei,result_digest:target.evidenceDigest.slice(2)},epoch,deadline});
 if(proof.proofDigest!==a.proofDigest||typed.digest!==a.voucherDigest||addr(verifyMessage(feePilotReleaseMessage(a),approval.signature))!==addr(owner))throw deny();
 return {...closed,status:"fee_operator_package_verified",jobId:target.jobId,proofDigest:proof.proofDigest,voucherDigest:typed.digest,deadline};
}
function configuration(env,mode){
 const role=mode==="issue"?"verifier":"payment",service=role==="verifier"?"nevocops-job-worker":"nevocops-payment-worker";
 if(!["verify","reserve","issue","execute","account"].includes(mode)||env.VERION_PROTOCOL_FEE_OPERATOR_ENABLED!=="true"||env.VERION_PROTOCOL_FEE_OPERATOR_ACK!=="exact-job-operator-v1"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.STANDARD_PRIVY_HANDOFF_ROLE!==role||env.RAILWAY_SERVICE_NAME!==service||flags.some(k=>env[k]==="true")||!env.ROBINHOOD_DATABASE_URL||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal")throw deny();
 if(role==="verifier"&&(env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY||env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET||env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY)||role==="payment"&&env.ROUTER_VERIFIER_PRIVATE_KEY)throw deny();
 // The exact target is embedded in the reviewed code, not supplied by operator.
 if(env.VERION_PROTOCOL_FEE_TEST_JOB_ID&&env.VERION_PROTOCOL_FEE_TEST_JOB_ID!==target.jobId)throw deny();
 return {...env,VERION_PROTOCOL_FEE_TEST_JOB_ID:target.jobId};
}
async function privateJson(path){
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const s=await file.stat();if(!s.isFile()||s.size>65536||(s.mode&0o077)!==0)throw deny();return JSON.parse(await file.readFile("utf8"));}finally{await file.close();}
}
// Candidate CLI entrypoints, never automatically invoked. A separate exact
// deployment approval and per-mode operator opt-in are required. No live
// invocation is performed in review or CI.
export async function runFeeOperator({mode,pkg,packet,proofDigest,pool,provider,env={},clock=Date.now}={}){
 try{
 const e=configuration(env,mode);
 if(mode==="verify")return verifyFeeOperatorPackage({pkg,owner:e.ROUTER_TEST_OWNER,now:Math.floor(clock()/1000)});
 if(e.VERION_PROTOCOL_FEE_OPERATOR_ACTION!==mode||pool?.options?.connectionString!==e.ROBINHOOD_DATABASE_URL)throw deny();
 if(mode==="account"){
  if(!hash(proofDigest))throw deny();
  return await reconcileJournaledFeeAccounting({pool,provider,env:{...e,VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED:"true",VERION_PROTOCOL_FEE_ACCOUNTING_ACK:"canonical-paid-route-receipt-v1",VERION_PROTOCOL_FEE_ACCOUNTING_JOB_ID:target.jobId,VERION_PROTOCOL_FEE_ACCOUNTING_PROOF_DIGEST:proofDigest}});
 }
 const reviewed=verifyFeeOperatorPackage({pkg,owner:e.ROUTER_TEST_OWNER,now:Math.floor(clock()/1000)});
 if(mode==="reserve"&&pkg.deadline-Math.floor(clock()/1000)<120)throw deny();
 if(mode==="reserve")return await reserveReviewedFeeJob({pool,provider,sessionOwner:e.ROUTER_TEST_OWNER,jobId:target.jobId,consent:pkg.consent,feeTerms:pkg.feeTerms,ownerSignature:pkg.ownerSignature,epoch:pkg.epoch,evidenceDigest:pkg.evidenceDigest,deadline:pkg.deadline,ownerReview:pkg.ownerReview,env:{...e,VERION_PROTOCOL_FEE_RESERVATION_ENABLED:"true",VERION_PROTOCOL_FEE_RESERVATION_ACK:"immutable-reservation-review-v1",VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED:"true",VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ACK:"exact-job-review-and-reservation-v1",VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true"}});
 if(mode==="issue")return await issueReviewedFeeHandoff({pool,provider,approval:pkg.approval,env:{...e,VERION_PROTOCOL_FEE_VERIFIER_ENABLED:"true",VERION_PROTOCOL_FEE_VERIFIER_ACK:"exact-fee-voucher-handoff-v1"}});
 const typed=routerTypedData({routerAddress:d.router,job:{id:target.jobId,payer_agent:target.payerAgent,worker_agent:target.workerAgent,reward_wei:target.rewardWei,result_digest:target.evidenceDigest.slice(2)},epoch:pkg.epoch,deadline:pkg.deadline});
 const signature=decryptFeeVoucher({typed,verifier:pkg.consent.verifier,privateKey:e.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY,terms:{jobId:target.jobId,proofDigest:reviewed.proofDigest,voucherDigest:reviewed.voucherDigest,keyDigest:e.STANDARD_PRIVY_HANDOFF_KEY_DIGEST},packet});
 return await executeOneShotFeePilot({pool,provider,verifierSignature:signature,approval:pkg.approval,env:{...e,VERION_PROTOCOL_FEE_ONE_SHOT_RELEASE:"reviewed-exact-job-v1",VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED:"true"}});
 }catch{return {...closed,status:"fee_operator_blocked"};}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 let pool,provider;
 try{
 const [mode,first,second,...extra]=process.argv.slice(2),env=process.env;
 if(extra.length||!first||(mode==="execute")!==!!second)throw deny();
 configuration(env,mode);
 if(mode!=="verify"&&env.VERION_PROTOCOL_FEE_OPERATOR_ACTION!==mode)throw deny();
 const pkg=mode==="account"?undefined:await privateJson(first),packet=mode==="execute"?await privateJson(second):undefined;
 if(mode!=="verify"){
  if(new URL(env.ROBINHOOD_RPC_URL).protocol!=="https:")throw deny();
  pool=new pg.Pool({connectionString:env.ROBINHOOD_DATABASE_URL,max:1,connectionTimeoutMillis:5000});
  provider=new JsonRpcProvider(env.ROBINHOOD_RPC_URL,undefined,{batchMaxCount:1});
 }
 const result=await runFeeOperator({mode,pkg,packet,proofDigest:mode==="account"?first:undefined,pool,provider,env});
 console.log(JSON.stringify(result));
 if(!["fee_operator_package_verified","fee_reservation_recorded","fee_voucher_encrypted_for_payment_worker","one_shot_submitted_receipt_pending","fee_accounting_recorded","fee_accounting_already_recorded"].includes(result.status))process.exitCode=1;
 }catch{console.log(JSON.stringify({...closed,status:"fee_operator_blocked"}));process.exitCode=1;}
 finally{provider?.destroy();if(pool)await pool.end();}
}
