import {createHash,sign} from "node:crypto";
import {Transaction,Interface,getAddress,keccak256,toQuantity} from "ethers";
import {canonicalPrivyRequest,parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {routerTypedData} from "./router-settlement.mjs";
import {readFileSync} from "node:fs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Live transport blocked");
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const abi=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
// A private transport candidate, NOT connected to any CLI, worker startup,
// API or broadcast. No real provider request during import or tests.
// No raw signed transaction leaves this module. A separate reviewed
// orchestration is required before this can be enabled.
export async function requestReviewedFeeSignature({client,jobId,authorization,verifierSignature,deadline,unsigned,observation,approval,env={},fetchImpl=globalThis.fetch,clock=Date.now}={}){
 const flags=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED"];
 // Deliberate hard release interlock: this branch has no live invocation.
 // A future independently reviewed release must replace this gate AND bind
 // a cryptographically authenticated operator approval to a locked fresh
 // execution observation, not just accept a caller's assertion.
 if(env.VERION_PROTOCOL_FEE_LIVE_TRANSPORT_RELEASE!=="reviewed-one-shot-release-v1"||env.VERION_PROTOCOL_FEE_LIVE_TRANSPORT_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true"))throw deny();
 // Until that orchestration exists there is intentionally no path to HTTP.
 throw deny();
}
// Pure request preparation and exact response validation, reusable by the
// future locked release. Neither function performs HTTP, signing a wallet
// transaction, or submission. Do not log authorization headers or responses.
export function prepareFeeTransportRequest({binding,unsigned,envelopeDigest,authKey,appSecret,now,expiresAt,maximumNetworkFeeWei,ownerTotalCapWei}={}){
 if(binding?.jobId!==target.jobId||addr(binding.gasWallet)!==addr(target.feeWalletAddress)||binding.walletId!=="qqc98bqwoawn60bpp44dd3v0"||binding.policyId!=="bh3pwdxt5thtew4k8jjvk697"||binding.signerId!=="f1ojsx51vsmz3tfzyk7spy5k"||!(/^[A-Za-z0-9_-]{1,128}$/).test(binding.appId||"")||typeof appSecret!=="string"||!appSecret||appSecret.length>4096||/[\r\n]/.test(appSecret)||!Number.isSafeInteger(now)||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>300000||!hash(envelopeDigest)||keccak256(unsigned)!==envelopeDigest)throw deny();
 const tx=Transaction.from(unsigned);
 if(tx.isSigned()||tx.unsignedSerialized!==unsigned||tx.type!==2||tx.chainId!==4663n||addr(tx.to)!==addr(d.routeAddress)||String(tx.value)!==target.feeWei||tx.gasLimit<21000n||tx.maxFeePerGas<=0n||tx.maxPriorityFeePerGas<0n||tx.maxPriorityFeePerGas>tx.maxFeePerGas||tx.accessList?.length!==0)throw deny();
 const [voucher,sig]=abi.decodeFunctionData("settleWithFee",tx.data);
 const deadline=Number(voucher.deadline);
 if(!Number.isSafeInteger(deadline)||deadline<=Math.floor(now/1000)||deadline*1000<expiresAt||!/^0x[0-9a-f]{130}$/i.test(sig))throw deny();
 const t=routerTypedData({routerAddress:d.router,job:{id:target.jobId,payer_agent:target.payerAgent,worker_agent:target.workerAgent,reward_wei:target.rewardWei,result_digest:target.evidenceDigest.slice(2)},epoch:String(voucher.epoch),deadline});
 if(tx.data!==abi.encodeFunctionData("settleWithFee",[t.message,sig])||typeof maximumNetworkFeeWei!=="string"||! /^[1-9][0-9]{0,77}$/.test(maximumNetworkFeeWei)||typeof ownerTotalCapWei!=="string"||! /^[1-9][0-9]{0,77}$/.test(ownerTotalCapWei)||tx.gasLimit*tx.maxFeePerGas>BigInt(maximumNetworkFeeWei)||BigInt(target.rewardWei)+tx.value+tx.gasLimit*tx.maxFeePerGas>BigInt(ownerTotalCapWei))throw deny();
 const key=parsePrivyAuthorizationKey(authKey),url="https://api.privy.io/v1/wallets/"+binding.walletId+"/rpc";
 const body={method:"eth_signTransaction",params:{transaction:{type:2,chain_id:4663,to:tx.to,data:tx.data,value:toQuantity(tx.value),nonce:toQuantity(tx.nonce),gas_limit:toQuantity(tx.gasLimit),max_fee_per_gas:toQuantity(tx.maxFeePerGas),max_priority_fee_per_gas:toQuantity(tx.maxPriorityFeePerGas)}}};
 const headers={"privy-app-id":binding.appId,"privy-request-expiry":String(Math.min(now+15000,expiresAt)),"privy-idempotency-key":createHash("sha256").update("verion-fee-envelope-v1:"+binding.walletId+":"+envelopeDigest).digest("hex")};
 const signature=sign("sha256",Buffer.from(canonicalPrivyRequest({version:1,method:"POST",url,body,headers})),key).toString("base64");
 return {url,body,headers:{...headers,Authorization:"Basic "+Buffer.from(binding.appId+":"+appSecret).toString("base64"),"Content-Type":"application/json","privy-authorization-signature":signature}};
}
export function verifyFeeTransportResponse({binding,unsigned,httpStatus,response}={}){
 if(binding?.jobId!==target.jobId||addr(binding.gasWallet)!==addr(target.feeWalletAddress)||httpStatus!==200||response?.method!=="eth_signTransaction"||typeof response.data?.signed_transaction!=="string"||response.data.signed_transaction.length>8192)throw deny();
 const raw=response.data.signed_transaction,signed=Transaction.from(raw);
 if(!signed.isSigned()||signed.serialized!==raw||signed.unsignedSerialized!==unsigned||addr(signed.from)!==addr(target.feeWalletAddress)||signed.chainId!==4663n)throw deny();
 return {status:"fee_transport_response_verified",txHash:signed.hash,envelopeDigest:keccak256(unsigned),paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false};
}
