import {createPublicKey} from "node:crypto";
import {readFile,stat} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {JsonRpcProvider} from "ethers";
import pg from "pg";
import {parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
import {reviewFeeOwnerIdentity} from "./protocol-fee-owner-review.mjs";
import {probeFeeProviderEnforcement} from "./protocol-fee-provider-enforcement.mjs";
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,providerEnforcementVerified:false};
const deny=()=>Error("Fee enforcement operator command blocked");
const fingerprint=k=>createPublicKey(parsePrivyAuthorizationKey(k)).export({type:"spki",format:"der"}).toString("base64");
const validSecret=s=>typeof s==="string"&&s.length>0&&s.length<=4096&&!/[\r\n]/.test(s);
export function inspectFeeEnforcementCredentials(env={}){
 let runtimeKeyValid=false,legacyKeyDifferent=false,adminKeyDifferentOrAbsent=false;
 try{
 const fee=fingerprint(env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY);
 runtimeKeyValid=true;
 legacyKeyDifferent=fee!==fingerprint(env.STANDARD_PRIVY_RUNTIME_AUTH_KEY);
 adminKeyDifferentOrAbsent=!env.STANDARD_PRIVY_POLICY_ADMIN_AUTH_KEY||fee!==fingerprint(env.STANDARD_PRIVY_POLICY_ADMIN_AUTH_KEY);
 }catch{}
 const checks={paused:env.SETTLEMENT_PAUSED==="true",readonlyScope:env.STANDARD_PRIVY_CREDENTIAL_SCOPE==="read_only",runtimeSecretPresent:validSecret(env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET),runtimeKeyValid,legacyKeyDifferent,adminKeyDifferentOrAbsent,syntheticProbeDisabled:env.VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED!=="true",broadcastDisabled:env.VERION_PROTOCOL_FEE_BROADCAST_ENABLED!=="true"};
 return {...closed,status:Object.values(checks).every(Boolean)?"fee_probe_credentials_present_unverified":"fee_probe_credentials_blocked",checks,providerSignerKeyMatchVerified:false};
}
async function readPackage(path){
 if(typeof path!=="string"||!path||path.length>1024)throw deny();
 const s=await stat(path);if(!s.isFile()||s.size>65536||(s.mode&0o077)!==0)throw deny();
 return JSON.parse(await readFile(path,"utf8"));
}
export async function runFeeEnforcementCommand({args,env=process.env,pool,provider,readPackageImpl=readPackage}){
 const [mode,...rest]=args;
 if(mode==="inspect-credentials"&&rest.length===0)return inspectFeeEnforcementCredentials(env);
 if(!["verify-owner","synthetic-probe"].includes(mode)||rest.length!==(mode==="verify-owner"?1:2)||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.VERION_PROTOCOL_FEE_BROADCAST_ENABLED==="true"||!env.ROBINHOOD_DATABASE_URL||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal"||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)throw deny();
 if(mode==="verify-owner"){
 if(env.VERION_PROTOCOL_FEE_OWNER_REVIEW_VERIFY_ENABLED!=="true")throw deny();
 return reviewFeeOwnerIdentity({pool,provider,env,package:await readPackageImpl(rest[0])});
 }
 if(env.VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED!=="true"||env.VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ACK!=="unfunded-intrinsic-invalid-only-v1")throw deny();
 const readiness=inspectFeeEnforcementCredentials({...env,VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED:"false"});
 if(readiness.status!=="fee_probe_credentials_present_unverified")throw deny();
 return probeFeeProviderEnforcement({pool,provider,env,ownerReview:await readPackageImpl(rest[0]),approval:await readPackageImpl(rest[1])});
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 let pool,provider;
 try{
 const args=process.argv.slice(2),env=process.env;
 if(args[0]!=="inspect-credentials"){
 if(!env.ROBINHOOD_DATABASE_URL||!env.ROBINHOOD_RPC_URL||new URL(env.ROBINHOOD_RPC_URL).protocol!=="https:")throw deny();
 pool=new pg.Pool({connectionString:env.ROBINHOOD_DATABASE_URL,max:1,connectionTimeoutMillis:5000});
 provider=new JsonRpcProvider(env.ROBINHOOD_RPC_URL,undefined,{batchMaxCount:1});
 }
 const result=await runFeeEnforcementCommand({args,env,pool,provider});
 console.log(JSON.stringify(result,null,2));
 if(!["fee_probe_credentials_present_unverified","fee_owner_review_signature_verified_only","synthetic_provider_cases_passed"].includes(result.status))process.exitCode=1;
 }catch{console.log(JSON.stringify({...closed,status:"fee_enforcement_command_blocked"}));process.exitCode=1;}
 finally{provider?.destroy();if(pool)await pool.end();}
}
