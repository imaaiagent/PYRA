import {createHash} from "node:crypto";
import {getAddress} from "ethers";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
const valid=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const addr=x=>getAddress(x).toLowerCase();
const deny=()=>Error("Privy read-only inspection unavailable");
const flags=["STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE"];
// Stable fingerprint of complete JSON snapshot. Not a semantic policy proof.
// Arrays retain order; unknown fields are included, not ignored.
function canonical(x,depth=0){
 if(depth>24)throw deny();
 if(x===null||typeof x==="boolean"||typeof x==="string")return JSON.stringify(x);
 if(typeof x==="number"&&Number.isFinite(x))return JSON.stringify(x);
 if(Array.isArray(x))return "["+x.map(v=>canonical(v,depth+1)).join(",")+"]";
 if(x&&Object.getPrototypeOf(x)===Object.prototype)return "{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+canonical(x[k],depth+1)).join(",")+"}";
 throw deny();
}
export function privySnapshotDigest(value){return "0x"+createHash("sha256").update(canonical(value)).digest("hex");}
export async function inspectStandardPrivyReadOnly({binding:b,expectedOwnerId,expectedWalletDigest,appSecret,env={},fetchImpl=globalThis.fetch}){
 try{
 if(env.STANDARD_PRIVY_READONLY_ENABLED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true")||!valid(b?.appId)||!valid(b.walletId)||!valid(b.policyId)||!valid(expectedOwnerId)||!/^0x[0-9a-f]{64}$/.test(expectedWalletDigest||"")||!/^0x[0-9a-f]{64}$/.test(b.policyDigest||"")||b.appId!==env.STANDARD_PRIVY_APP_ID||b.agentId!==env.STANDARD_PRIVY_TEST_AGENT_ID||b.walletId!==env.STANDARD_PRIVY_TEST_WALLET_ID||b.policyId!==env.STANDARD_PRIVY_TEST_POLICY_ID||b.externalId!==standardPrivyExternalId(b)||typeof appSecret!=="string"||appSecret.length<1||appSecret.length>4096||/[\r\n]/.test(appSecret))throw deny();
 const headers={Authorization:"Basic "+Buffer.from(b.appId+":"+appSecret).toString("base64"),"privy-app-id":b.appId,Accept:"application/json"};
 async function read(path){
  const r=await fetchImpl("https://api.privy.io/v1/"+path,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw deny();
  const data=await r.text();if(Buffer.byteLength(data)>262144)throw deny();
  return JSON.parse(data);
 }
 function checkWallet(wallet){
  if(wallet?.id!==b.walletId||wallet.external_id!==b.externalId||wallet.chain_type!=="ethereum"||addr(wallet.address)!==addr(b.gasWallet)||wallet.owner_id!==expectedOwnerId||!Array.isArray(wallet.policy_ids)||wallet.policy_ids.length!==1||wallet.policy_ids[0]!==b.policyId||privySnapshotDigest(wallet)!==expectedWalletDigest)throw deny();
 }
 const wallet=await read("wallets/"+b.walletId);checkWallet(wallet);
 const policy=await read("policies/"+b.policyId);
 if(policy?.id!==b.policyId||policy.chain_type!=="ethereum"||!Array.isArray(policy.rules)||policy.rules.length===0||privySnapshotDigest(policy)!==b.policyDigest)throw deny();
 // Re-read both snapshots to detect changes during the diagnostic.
 checkWallet(await read("wallets/"+b.walletId));
 if(privySnapshotDigest(await read("policies/"+b.policyId))!==b.policyDigest)throw deny();
 return {status:"provider_snapshots_match",walletIdentityObserved:true,policySnapshotMatches:true,providerPolicyVerified:false,credentialScopeVerified:false,paymentAuthorized:false,broadcast:false};
 }catch{throw deny();}
}
