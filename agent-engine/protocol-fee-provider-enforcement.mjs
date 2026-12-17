import {createHash,sign} from "node:crypto";
import {getAddress} from "ethers";
import {buildFeeEnforcementCases,reviewFeeEnforcementResponse} from "./protocol-fee-enforcement-review.mjs";
import {preflightFeePilot} from "./protocol-fee-pilot-preflight.mjs";
import {verifyFeeOwnerReviewPackage} from "./protocol-fee-owner-review.mjs";
import {canonicalPrivyRequest,parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
import {normalizeFeeIdentity,probeFeeWalletIdentity} from "./protocol-fee-wallet-binding.mjs";
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,providerEnforcementVerified:false};
const deny=()=>Error("Fee synthetic provider probe blocked");
const addr=x=>getAddress(x).toLowerCase();
const qty=x=>"0x"+BigInt(x).toString(16);
const exactJob="03cdefa7-c96b-47c7-aa89-5ec5915d4a4a",exactWallet="qqc98bqwoawn60bpp44dd3v0",exactAddress="0xb455986ce4644c7d29292ccdbff22778e99ab321";
const exactSigner="f1ojsx51vsmz3tfzyk7spy5k",exactPolicy="bh3pwdxt5thtew4k8jjvk697";
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED"];
// Pure formatting for the seven intrinsic-invalid cases. No secret or network.
export function feeSyntheticRequest({binding,legacy,caseName}){
 const c=buildFeeEnforcementCases({binding,legacy}).find(x=>x.name===caseName);
 if(!c||c.tx.gasLimit!==1n)throw deny();
 const t=c.tx;
 return {method:"eth_signTransaction",params:{transaction:{type:2,chain_id:t.chainId,to:t.to,value:qty(t.value),nonce:qty(t.nonce),gas_limit:qty(t.gasLimit),max_fee_per_gas:qty(t.maxFeePerGas),max_priority_fee_per_gas:qty(t.maxPriorityFeePerGas),data:t.data}}};
}
// Internal candidate only; no startup, CLI, production deployment or worker
// caller. The explicit probe approval is separate from payment and identity
// review. No raw signature/transaction returned or submitted to a chain.
export async function probeFeeProviderEnforcement({pool,provider,env={},ownerReview,approval,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 let stage="gate";const results=[];
 try{
 if(env.VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED!=="true"||env.VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ACK!=="unfunded-intrinsic-invalid-only-v1"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true")||!approval||approval.action!=="synthetic-fee-wallet-sign-only"||approval.jobId!==exactJob||approval.walletId!==exactWallet||!Number.isSafeInteger(approval.expiresAt))return {...closed,status:"disabled"};
 const initial=clock();
 if(!Number.isSafeInteger(initial)||approval.expiresAt<=initial||approval.expiresAt-initial>300000)throw deny();
 const secret=env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET,keyText=env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY;
 if(typeof secret!=="string"||!secret||secret.length>4096||/[\r\n]/.test(secret)||keyText===env.STANDARD_PRIVY_RUNTIME_AUTH_KEY||keyText===env.STANDARD_PRIVY_POLICY_ADMIN_AUTH_KEY)throw deny();
 const key=parsePrivyAuthorizationKey(keyText);
 stage="owner_review";
 const preview=await preflightFeePilot({pool,provider,env:{...env,VERION_PROTOCOL_FEE_IDENTITY_PREVIEW_ENABLED:"true"},fetchImpl,identityOnly:true});
 const b=normalizeFeeIdentity(preview.binding,preview.legacy),legacy=preview.legacy;
 if(b.jobId!==exactJob||b.walletId!==exactWallet||addr(b.gasWallet)!==exactAddress||b.signerId!==exactSigner||b.policyId!==exactPolicy)throw deny();
 async function safe(){
  const now=clock();
  if(!Number.isSafeInteger(now)||now<initial||now>=approval.expiresAt||(await provider.getNetwork()).chainId!==4663n)throw deny();
  const h=await provider.getBlock("latest");
  if(!h?.hash||!Number.isSafeInteger(h.timestamp)||!Number.isSafeInteger(h.number)||await provider.getCode(b.gasWallet,h.number)!=="0x"||await provider.getBalance(b.gasWallet,"latest")!==0n||await provider.getBalance(b.gasWallet,"pending")!==0n||await provider.getTransactionCount(b.gasWallet,"latest")!==0||await provider.getTransactionCount(b.gasWallet,"pending")!==0||(await provider.getBlock(h.number))?.hash!==h.hash)throw deny();
  verifyFeeOwnerReviewPackage({preview,package:ownerReview,now:h.timestamp});
  const observed=await probeFeeWalletIdentity({binding:b,legacy,provider,env:{...env,VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true"},fetchImpl});
  if(observed.status!=="fee_wallet_identity_observed"||observed.snapshotsMatch!==true||clock()>=approval.expiresAt)throw deny();
 }
 stage="synthetic_cases";
 for(const c of buildFeeEnforcementCases({binding:b,legacy})){
  await safe();
  const now=clock(),url="https://api.privy.io/v1/wallets/"+exactWallet+"/rpc",body=feeSyntheticRequest({binding:b,legacy,caseName:c.name});
  const expiry=Math.min(now+15000,approval.expiresAt);
  if(!Number.isSafeInteger(now)||expiry<=now)throw deny();
  const headers={"privy-app-id":b.appId,"privy-request-expiry":String(expiry),"privy-idempotency-key":createHash("sha256").update("verion-fee-synthetic-v1:"+exactWallet+":"+approval.expiresAt+":"+canonicalPrivyRequest(body)).digest("hex")};
  const signature=sign("sha256",Buffer.from(canonicalPrivyRequest({version:1,method:"POST",url,body,headers})),key).toString("base64");
  const r=await fetchImpl(url,{method:"POST",headers:{...headers,Authorization:"Basic "+Buffer.from(b.appId+":"+secret).toString("base64"),"Content-Type":"application/json","privy-authorization-signature":signature},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(10000)});
  const raw=await r.text();if(Buffer.byteLength(raw)>16384)throw deny();
  const verdict=reviewFeeEnforcementResponse({binding:b,legacy,caseName:c.name,httpStatus:r.status,response:JSON.parse(raw)});
  results.push({name:c.name,status:verdict.status,httpStatus:r.status});
  if(verdict.status!==(c.allow?"synthetic_signature_shape_verified":"policy_denial_shape_verified"))return {...closed,status:"synthetic_probe_inconclusive",results};
 }
 stage="postcheck";await safe();
 return {...closed,status:"synthetic_provider_cases_passed",syntheticPolicyCasesVerified:true,results};
 }catch{return {...closed,status:"synthetic_probe_blocked",stage,results};}
}
