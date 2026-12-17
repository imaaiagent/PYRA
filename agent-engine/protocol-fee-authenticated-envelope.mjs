import {createHash,sign,createPublicKey} from "node:crypto";
import {Transaction,getAddress,toQuantity,keccak256} from "ethers";
import {canonicalPrivyRequest,parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
import {reviewJournaledFeeExecution} from "./protocol-fee-execution-review.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const addr=x=>getAddress(x).toLowerCase();
const deny=()=>Error("Authenticated fee envelope rejected");
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,retryAllowed:false,providerEnforcementVerified:false};
const flags=["PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED"];
// Rehearsal only. Real authenticated request shape, disposable CI keys and
// caller-supplied in-process mock; never accepts a production database or
// production runtime credentials. No network transport, no raw tx output.
export async function rehearseAuthenticatedFeeEnvelope({client,jobId,authorization,verifierSignature,deadline,unsigned,observation,fixtureAuthKey,fixtureSecret,fixtureTransport,env={},clock=Date.now}={}){
 if(env.VERION_PROTOCOL_FEE_AUTH_FIXTURE!=="isolated-ci-only"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true")||typeof fixtureTransport!=="function"||env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY||env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET||env.STANDARD_PRIVY_RUNTIME_AUTH_KEY||env.STANDARD_PRIVY_RUNTIME_APP_SECRET||typeof fixtureSecret!=="string"||!/^fixture-[a-z0-9-]{1,64}$/.test(fixtureSecret))throw deny();
 const url=new URL(env.ROBINHOOD_DATABASE_URL||"");
 if(!["localhost","127.0.0.1"].includes(url.hostname)||url.pathname!=="/verion_fee_ci")throw deny();
 const {rows:[db]}=await client.query("SELECT current_database() AS name");
 if(db?.name!=="verion_fee_ci")throw deny();
 const reviewed=await reviewJournaledFeeExecution({client,jobId,authorization,verifierSignature,deadline,unsigned,observation});
 if(reviewed.status!=="fee_attempt_already_journaled"||reviewed.paymentAuthorized!==false||reviewed.broadcast!==false)throw deny();
 const identity=await readJournaledFeeIdentity({client,jobId}),b=identity?.binding;
 const {rows:[a]}=await client.query("SELECT gas_wallet,envelope_digest FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId]);
 const {rows:[h]}=await client.query("SELECT tx_hash FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=$1",[jobId]);
 if(!b||!a||h||a.envelope_digest!==keccak256(unsigned)||a.envelope_digest!==reviewed.envelopeDigest||addr(a.gas_wallet)!==b.gasWallet)throw deny();
 const tx=Transaction.from(unsigned);
 if(tx.isSigned()||tx.chainId!==4663n||tx.type!==2||addr(tx.to)!==addr(d.routeAddress)||tx.value!==BigInt(b.feeWei)||tx.gasLimit<=21000n||tx.accessList?.length!==0)throw deny();
 const key=parsePrivyAuthorizationKey(fixtureAuthKey),now=clock();
 if(!Number.isSafeInteger(now)||now<1)throw deny();
 const body={method:"eth_signTransaction",params:{transaction:{type:2,chain_id:4663,to:tx.to,data:tx.data,value:toQuantity(tx.value),nonce:toQuantity(tx.nonce),gas_limit:toQuantity(tx.gasLimit),max_fee_per_gas:toQuantity(tx.maxFeePerGas),max_priority_fee_per_gas:toQuantity(tx.maxPriorityFeePerGas)}}};
 const requestUrl="https://api.privy.io/v1/wallets/"+b.walletId+"/rpc";
 const headers={"privy-app-id":b.appId,"privy-request-expiry":String(now+15000),"privy-idempotency-key":createHash("sha256").update("verion-fee-envelope-v1:"+b.walletId+":"+reviewed.envelopeDigest).digest("hex")};
 const signature=sign("sha256",Buffer.from(canonicalPrivyRequest({version:1,method:"POST",url:requestUrl,body,headers})),key).toString("base64");
 // The fixture adapter is intentionally not fetch: no URL invocation here.
 const response=await fixtureTransport({url:requestUrl,method:"POST",body,headers,authorizationSignature:signature,fixtureSecret,publicKey:createPublicKey(key)});
 if(response?.httpStatus!==200||response.body?.method!=="eth_signTransaction"||typeof response.body.data?.signed_transaction!=="string"||response.body.data.signed_transaction.length>8192)throw deny();
 const raw=response.body.data.signed_transaction,signed=Transaction.from(raw);
 if(!signed.isSigned()||signed.serialized!==raw||signed.unsignedSerialized!==unsigned||addr(signed.from)!==b.gasWallet||signed.chainId!==4663n)throw deny();
 return {...closed,status:"isolated_authenticated_fee_envelope_verified",jobId,envelopeDigest:reviewed.envelopeDigest,maximumNetworkFeeWei:reviewed.maximumNetworkFeeWei,feeWei:reviewed.feeWei,signatureVerified:true,signedTxHash:signed.hash,transportMode:"in_process_fixture"};
}
