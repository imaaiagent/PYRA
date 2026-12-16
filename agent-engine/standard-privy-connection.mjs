import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
import {getAddress} from "ethers";
const flags=["STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
export async function probePrivyConnection({env=process.env,provider,fetchImpl=globalThis.fetch}={}){
 const base={credentialScopeVerified:false,walletCreated:false,paymentAuthorized:false,broadcast:false};
 try{
 if(env.STANDARD_PRIVY_CONNECTION_PROBE_ENABLED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true"))return {...base,status:"disabled"};
 const appId=env.STANDARD_PRIVY_APP_ID,secret=env.STANDARD_PRIVY_READONLY_APP_SECRET,agentId=env.ROUTER_TEST_PAYER_AGENT_ID;
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(appId||"")||typeof secret!=="string"||secret.length<1||secret.length>4096||/[\r\n]/.test(secret))return {...base,status:"credentials_missing_or_invalid"};
 if((await provider.getNetwork()).chainId!==4663n)return {...base,status:"wrong_chain"};
 const owner=getAddress(env.ROUTER_TEST_OWNER),vault=getAddress(env.ROBINHOOD_VAULT_ADDRESS);
 const externalId=standardPrivyExternalId({owner,vault,agentId});
 const res=await fetchImpl("https://api.privy.io/v1/wallets?external_id="+externalId,{method:"GET",headers:{Authorization:"Basic "+Buffer.from(appId+":"+secret).toString("base64"),"privy-app-id":appId,Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!res.ok)return {...base,status:res.status===401||res.status===403?"authentication_or_scope_rejected":res.status===429?"rate_limited":"provider_rejected",httpStatus:res.status};
 const raw=await res.text();if(Buffer.byteLength(raw)>262144)return {...base,status:"unexpected_response"};
 const data=JSON.parse(raw);
 if(!Array.isArray(data?.data)||data.data.length>1||data.next_cursor)return {...base,status:"unexpected_response"};
 if(data.data.some(x=>x.external_id!==externalId||x.chain_type!=="ethereum"))return {...base,status:"unexpected_response"};
 return {...base,status:"api_read_succeeded",walletFound:data.data.length===1};
 }catch{return {...base,status:"connection_or_response_unavailable"};}
}
