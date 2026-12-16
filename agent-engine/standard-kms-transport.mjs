import {buildStandardKmsRequest,verifyStandardKmsResponse} from "./standard-kms-envelope.mjs";
const deny=()=>Error("Standard KMS signer unavailable or disabled");
// Unwired internal adapter. Explicit single-job pilot scope, no generic digest
// signing, no key creation, no retry, no broadcast. Caller must hold the locked
// trusted reservation and independently validate current chain/fee observations.
export async function requestStandardKmsSignature({binding,signing,pinnedKeyRing,getAccessToken,fetchImpl=globalThis.fetch,env={}}){
 try{
 const c=signing?.consent;
 if(env.STANDARD_KMS_SIGNING_PILOT_ENABLED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_AGENT_EXECUTION_ENABLED==="true"||env.ROUTER_RUNTIME_ENABLED==="true"||env.ROUTER_BROADCAST_PILOT_ENABLED==="true"||env.PAYMENT_EXECUTION_ENABLED==="true"||env.SETTLEMENT_EXECUTION_ENABLED==="true"||env.STANDARD_KMS_TEST_JOB_ID!==c?.jobId||env.STANDARD_KMS_TEST_AGENT_ID!==c?.payer||env.STANDARD_GAS_KEY_RING!==pinnedKeyRing||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").some(x=>x.trim().toLowerCase()===c.owner.toLowerCase())||typeof getAccessToken!=="function"||typeof fetchImpl!=="function")throw deny();
 // Clone the reviewed data to prevent mutation while awaiting credentials.
 const requestArgs=structuredClone({binding,signing,pinnedKeyRing}),req=buildStandardKmsRequest(requestArgs);
 const token=await getAccessToken();
 if(typeof token!=="string"||token.length<1||token.length>8192||!/^[-A-Za-z0-9._~+/=]+$/.test(token))throw deny();
 const res=await fetchImpl("https://cloudkms.googleapis.com/v1/"+req.name+":asymmetricSign",{method:"POST",headers:{Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"},body:JSON.stringify(req.body),redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw deny();
 return verifyStandardKmsResponse({...requestArgs,response:await res.json()});
 }catch{throw deny();}
}
