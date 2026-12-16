import {getAddress} from "ethers";
import {privySnapshotDigest} from "./standard-privy-readonly.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
const flags=["STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
const valid=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const addr=x=>getAddress(x).toLowerCase();
export function inspectWallet(w,{walletId,address,ownerId,policyId,signerId,externalId}){
 const one=w?.additional_signers?.[0];
 const onePolicy=arr=>Array.isArray(arr)&&arr.length===1&&arr[0]===policyId;
 const identityMatches=w?.id===walletId&&w.chain_type==="ethereum"&&addr(w.address)===addr(address);
 const ownerMatches=valid(ownerId)&&w.owner_id===ownerId;
 const policyMatches=onePolicy(w.policy_ids);
 const signerShapeMatches=Array.isArray(w.additional_signers)&&w.additional_signers.length===1&&valid(one?.signer_id)&&one.signer_id!==ownerId&&onePolicy(one.override_policy_ids);
 return {identityMatches,ownerMatches,policyMatches,signerShapeMatches,signerMatches:signerShapeMatches&&valid(signerId)&&one.signer_id===signerId,observedSignerId:signerShapeMatches?one.signer_id:null,externalIdMatches:w.external_id===externalId,externalIdPresent:typeof w.external_id==="string"&&w.external_id.length>0,unexported:w.exported_at===null,active:w.archived_at===null,notImported:w.imported_at===null,policyEnforcementVerified:false};
}
export async function probePrivyWallet({env=process.env,provider,fetchImpl=globalThis.fetch}={}){
 const base={credentialScopeVerified:false,walletCreated:false,paymentAuthorized:false,broadcast:false};
 try{
 if(env.STANDARD_PRIVY_WALLET_PROBE_ENABLED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true"))return {...base,status:"disabled"};
 const app=env.STANDARD_PRIVY_APP_ID,secret=env.STANDARD_PRIVY_READONLY_APP_SECRET,walletId=env.STANDARD_PRIVY_TEST_WALLET_ID,address=env.STANDARD_PRIVY_TEST_WALLET_ADDRESS,ownerId=env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID,policyId=env.STANDARD_PRIVY_TEST_POLICY_ID;
 if(![app,walletId,ownerId,policyId].every(valid)||typeof secret!=="string"||!secret||secret.length>4096||/[\r\n]/.test(secret))return {...base,status:"configuration_missing"};
 if((await provider.getNetwork()).chainId!==4663n)return {...base,status:"wrong_chain"};
 const externalId=standardPrivyExternalId({owner:env.ROUTER_TEST_OWNER,vault:env.ROBINHOOD_VAULT_ADDRESS,agentId:env.ROUTER_TEST_PAYER_AGENT_ID});
 const res=await fetchImpl("https://api.privy.io/v1/wallets/"+walletId,{method:"GET",headers:{Authorization:"Basic "+Buffer.from(app+":"+secret).toString("base64"),"privy-app-id":app,Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!res.ok)return {...base,status:"provider_rejected",httpStatus:res.status};
 const raw=await res.text();if(Buffer.byteLength(raw)>262144)return {...base,status:"unexpected_response"};
 const wallet=JSON.parse(raw),checks=inspectWallet(wallet,{walletId,address,ownerId,policyId,externalId,signerId:env.STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID});
 const {observedSignerId,...rest}=checks;
 return {...base,...rest,observedSignerId,status:checks.identityMatches&&checks.ownerMatches&&checks.policyMatches&&checks.signerShapeMatches?"wallet_controls_observed":"wallet_controls_mismatch",walletDigest:privySnapshotDigest(wallet)};
 }catch{return {...base,status:"inspection_unavailable"};}
}
