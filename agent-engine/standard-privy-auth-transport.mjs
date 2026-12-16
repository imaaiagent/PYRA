import {createPrivateKey,sign,createHash} from "node:crypto";
import {prepareStandardPrivySignOnly} from "./standard-privy-sign-only.mjs";
import {verifyStandardSignedTransaction} from "./standard-agent-signing.mjs";
const deny=()=>Error("Privy authenticated sign-only transport unavailable");
export function canonicalPrivyRequest(value){
 if(value===null||typeof value==="string"||typeof value==="boolean"||(typeof value==="number"&&Number.isSafeInteger(value)))return JSON.stringify(value);
 if(Array.isArray(value))return "["+value.map(canonicalPrivyRequest).join(",")+"]";
 if(value&&Object.getPrototypeOf(value)===Object.prototype)return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonicalPrivyRequest(value[k])).join(",")+"}";
 throw deny();
}
export function parsePrivyAuthorizationKey(value){
 if(typeof value!=="string"||value.length>4096)throw deny();
 const encoded=value.startsWith("wallet-auth:")?value.slice(12):value;
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw deny();
 const bytes=Buffer.from(encoded,"base64");
 if(bytes.toString("base64")!==encoded)throw deny();
 const key=createPrivateKey({key:bytes,format:"der",type:"pkcs8"});
 if(key.asymmetricKeyType!=="ec"||key.asymmetricKeyDetails?.namedCurve!=="prime256v1")throw deny();
 return key;
}
// Not wired to a worker. Only an independently authorized, fully validated
// settlement envelope can enter this transport. Manual pilot reviews are
// not yet an execution binding and cannot enter this path.
export async function requestAuthenticatedPrivySignature({binding,signing,env={},fetchImpl=globalThis.fetch,clock=Date.now}){
 try{
 if(env.STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED!=="true"||env.STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="full_access")throw deny();
 const args=structuredClone({binding,signing,env});
 const req=prepareStandardPrivySignOnly(args);
 const app=args.binding.appId,secret=env.STANDARD_PRIVY_RUNTIME_APP_SECRET;
 if(typeof secret!=="string"||!secret||secret.length>4096||/[\r\n]/.test(secret))throw deny();
 const key=parsePrivyAuthorizationKey(env.STANDARD_PRIVY_RUNTIME_AUTH_KEY);
 const now=clock();if(!Number.isSafeInteger(now)||now<=0)throw deny();
 const url="https://api.privy.io/v1/wallets/"+req.walletId+"/rpc",body={method:"eth_signTransaction",params:req.params};
 const headers={"privy-app-id":app,"privy-request-expiry":String(now+15000),"privy-idempotency-key":createHash("sha256").update(app+":"+req.walletId+":"+req.digest).digest("hex")};
 const signature=sign("sha256",Buffer.from(canonicalPrivyRequest({version:1,method:"POST",url,body,headers})),key).toString("base64");
 const r=await fetchImpl(url,{method:"POST",headers:{...headers,Authorization:"Basic "+Buffer.from(app+":"+secret).toString("base64"),"Content-Type":"application/json","privy-authorization-signature":signature},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw deny();
 const raw=await r.text();if(Buffer.byteLength(raw)>16384)throw deny();
 const response=JSON.parse(raw);
 if(response?.method!=="eth_signTransaction"||typeof response.data?.signed_transaction!=="string")throw deny();
 return verifyStandardSignedTransaction(args.signing,response.data.signed_transaction);
 }catch{throw deny();}
}
