import {createPublicKey,createPrivateKey,createHash} from "node:crypto";
import {Wallet,getAddress} from "ethers";
import {parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
const hash=x=>"0x"+createHash("sha256").update(x).digest("hex");
const base={paymentAuthorized:false,broadcast:false,executionReady:false};
export function inspectPrivyWorkerConfig(env,role){
 if(env.STANDARD_PRIVY_WORKER_CONFIG_AUDIT_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||!["verifier","payment"].includes(role)||env.STANDARD_PRIVY_HANDOFF_ROLE!==role||["STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED"].some(k=>env[k]==="true"))return {...base,status:"disabled"};
 let handoffKeyMatches=false,runtimeAuthKeyValid=false,verifierKeyMatches=false;
 try{
 const key=role==="verifier"?createPublicKey(env.STANDARD_PRIVY_HANDOFF_PUBLIC_KEY):createPublicKey(createPrivateKey(env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY));
 handoffKeyMatches=key.asymmetricKeyType==="rsa"&&key.asymmetricKeyDetails.modulusLength===3072&&key.asymmetricKeyDetails.publicExponent===65537n&&hash(key.export({format:"der",type:"spki"}))===env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST;
 }catch{}
 if(role==="verifier"){try{verifierKeyMatches=new Wallet(env.ROUTER_VERIFIER_PRIVATE_KEY).address===getAddress(env.ROUTER_VERIFIER_ADDRESS);}catch{}}
 if(role==="payment"){try{parsePrivyAuthorizationKey(env.STANDARD_PRIVY_RUNTIME_AUTH_KEY);runtimeAuthKeyValid=true;}catch{}}
 const forbidden=role==="verifier"?["STANDARD_PRIVY_HANDOFF_PRIVATE_KEY","STANDARD_PRIVY_RUNTIME_AUTH_KEY","STANDARD_PRIVY_RUNTIME_APP_SECRET","ROUTER_RELAYER_PRIVATE_KEY"]:["STANDARD_PRIVY_HANDOFF_PUBLIC_KEY","ROUTER_VERIFIER_PRIVATE_KEY","ROUTER_RELAYER_PRIVATE_KEY","OPERATOR_PRIVATE_KEY","SETTLEMENT_OPERATOR_PRIVATE_KEY","SETTLEMENT_OPERATOR_KEYS_JSON"];
 const legacyKeysPresent=forbidden.filter(k=>Boolean(env[k]));
 const blockers=[];
 if(!handoffKeyMatches)blockers.push("handoff_key_mismatch");
 if(role==="verifier"&&!verifierKeyMatches)blockers.push("verifier_key_mismatch");
 if(role==="payment"&&!runtimeAuthKeyValid)blockers.push("runtime_auth_key_invalid");
 if(role==="payment"&&(!env.STANDARD_PRIVY_RUNTIME_APP_SECRET||env.STANDARD_PRIVY_RUNTIME_APP_SECRET===env.STANDARD_PRIVY_READONLY_APP_SECRET))blockers.push("runtime_secret_missing_or_not_separate");
 if(legacyKeysPresent.length)blockers.push("cross_role_or_legacy_credentials_present");
 return {...base,status:blockers.length?"worker_config_blocked":"worker_config_valid",role,handoffKeyMatches,...(role==="verifier"?{verifierKeyMatches}:{runtimeAuthKeyValid}),legacyKeysPresent,blockers};
}
