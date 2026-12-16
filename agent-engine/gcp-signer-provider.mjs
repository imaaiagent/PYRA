import {createPublicKey} from "node:crypto";
import {computeAddress,getAddress,id,ZeroAddress} from "ethers";
const algorithm="EC_SIGN_SECP256K1_SHA256",protectionLevel="HSM";
const origin="https://cloudkms.googleapis.com/v1/";
const invalid=()=>Error("KMS signer provisioning unavailable or invalid");
export function crc32c(input){
 let crc=0xffffffff;
 for(const b of Buffer.from(input)){crc^=b;for(let n=0;n<8;n++)crc=(crc>>>1)^((crc&1)?0x82f63b78:0);}
 return (crc^0xffffffff)>>>0;
}
function binding(input,purpose){
 const {chainId,agentId,owner,vaultAddress,requestId}=input??{};
 if(chainId!==4663||typeof agentId!=="string"||!/^[1-9][0-9]{0,77}$/.test(agentId)||BigInt(agentId)>=2n**256n)throw invalid();
 const o=getAddress(owner).toLowerCase(),v=getAddress(vaultAddress).toLowerCase();
 if(o===ZeroAddress||v===ZeroAddress||requestId!==id([purpose==="standard_gas"?"verion-standard-gas-v1":"verion-signer-v1","4663",v,agentId,o].join(":")))throw invalid();
 const suffix=requestId.slice(2);
 return {owner:o,keyId:"verion-"+Buffer.from(suffix,"hex").toString("base64url"),labels:{verion_request_a:suffix.slice(0,32),verion_request_b:suffix.slice(32),verion_chain:"4663"}};
}
function checkKey(k,name,labels){
 if(k?.name!==name||k.purpose!=="ASYMMETRIC_SIGN"||k.versionTemplate?.algorithm!==algorithm||k.versionTemplate?.protectionLevel!==protectionLevel||Object.entries(labels).some(([a,b])=>k.labels?.[a]!==b)||k.importOnly===true)throw invalid();
}
function deriveAddress(pem){
 if(typeof pem!=="string"||pem.length>2048||!pem.startsWith("-----BEGIN PUBLIC KEY-----")||pem.includes("PRIVATE KEY"))throw invalid();
 const key=createPublicKey(pem);
 if(key.asymmetricKeyType!=="ec"||key.asymmetricKeyDetails?.namedCurve!=="secp256k1")throw invalid();
 const {x,y}=key.export({format:"jwk"});
 const X=Buffer.from(x,"base64url"),Y=Buffer.from(y,"base64url");
 if(X.length!==32||Y.length!==32)throw invalid();
 return computeAddress("0x04"+X.toString("hex")+Y.toString("hex")).toLowerCase();
}
// Only provisioning and public-key reads. The caller must provide a short-lived OAuth token
// from an approved workload identity with create/get/view permissions, NEVER sign permission.
// Key ring is operator-controlled, fixed per installation, and must not be silently changed.
export function createGcpSignerProvider({keyRing,getAccessToken,fetchImpl=globalThis.fetch,purpose="legacy_operator"}={}){
 if(!["legacy_operator","standard_gas"].includes(purpose))throw invalid();
 if(typeof keyRing!=="string"||!/^projects\/[a-z0-9-]{1,63}\/locations\/[a-z0-9-]{1,63}\/keyRings\/[A-Za-z0-9_-]{1,63}$/.test(keyRing)||typeof getAccessToken!=="function"||typeof fetchImpl!=="function")throw invalid();
 async function call(path,method="GET",body){
  const token=await getAccessToken();
  if(typeof token!=="string"||token.length<1||token.length>8192||!/^[-A-Za-z0-9._~+/=]+$/.test(token))throw invalid();
  const response=await fetchImpl(origin+path,{method,headers:{Authorization:"Bearer "+token,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(10000)});
  if(response.status===404||response.status===409)return {status:response.status};
  if(!response.ok)throw invalid();
  return {status:response.status,data:await response.json()};
 }
 return Object.freeze({async createOrGet(input){
  try{
   if(input?.keyRing!==keyRing)throw invalid();
   const {owner,keyId,labels}=binding(input,purpose),name=keyRing+"/cryptoKeys/"+keyId,version=name+"/cryptoKeyVersions/1";
   let k=await call(name);
   if(k.status===404){
    const result=await call(keyRing+"/cryptoKeys?cryptoKeyId="+keyId,"POST",{purpose:"ASYMMETRIC_SIGN",versionTemplate:{algorithm,protectionLevel},labels});
    if(result.status!==409)checkKey(result.data,name,labels);
    // Recover the same immutable resource after conflicts; a later retry also reuses its ID.
    k=await call(name);
   }
   checkKey(k.data,name,labels);
   const v=(await call(version)).data;
   if(v?.name!==version||v.algorithm!==algorithm||v.protectionLevel!==protectionLevel||v.state!=="ENABLED"||v.importJob||v.importTime)throw invalid();
   const pub=(await call(version+"/publicKey")).data;
   if(pub?.name!==version||pub.algorithm!==algorithm||pub.protectionLevel!==protectionLevel||typeof pub.pem!=="string"||pub.pem.length>2048||String(crc32c(pub.pem))!==pub.pemCrc32c)throw invalid();
   const address=deriveAddress(pub.pem);
   if(address===owner||address===ZeroAddress)throw invalid();
   return {address,keyRef:keyId,keyVersionResource:version};
  }catch{throw invalid();}
 }});
}
