import {getAddress,id,getBytes,ZeroAddress} from "ethers";
import {crc32c} from "./gcp-signer-provider.mjs";
import {standardAgentSigningDigest,assembleStandardAgentSignature} from "./standard-agent-signing.mjs";
const fail=()=>Error("Invalid standard gas KMS envelope");
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw fail();return a;};
const ring=/^projects\/[a-z0-9-]{1,63}\/locations\/[a-z0-9-]{1,63}\/keyRings\/[A-Za-z0-9_-]{1,63}$/;
// Pure request/response validation, not a generic digest signer. No credentials or I/O.
export function buildStandardKmsRequest({binding,signing,pinnedKeyRing}){
 try{
 const c=signing.consent;
 if(!ring.test(pinnedKeyRing)||binding.state!=="provisioned"||binding.chainId!==4663||binding.agentId!==c.payer||binding.keyRing!==pinnedKeyRing||binding.routerCodeHash!==c.routerCodeHash)throw fail();
 for(const k of ["owner","vault","router","gasWallet"])if(addr(binding[k])!==addr(c[k]))throw fail();
 const requestId=id(["verion-standard-gas-v1","4663",addr(c.vault),c.payer,addr(c.owner)].join(":")),keyRef="verion-"+Buffer.from(requestId.slice(2),"hex").toString("base64url"),name=pinnedKeyRing+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1";
 if(binding.requestId!==requestId||binding.keyRef!==keyRef||binding.keyVersionResource!==name)throw fail();
 const digest=Buffer.from(getBytes(standardAgentSigningDigest(signing).digest));
 return {name,body:{digest:{sha256:digest.toString("base64")},digestCrc32c:String(crc32c(digest))}};
 }catch{throw fail();}
}
export function verifyStandardKmsResponse({binding,signing,pinnedKeyRing,response}){
 try{
 const {name}=buildStandardKmsRequest({binding,signing,pinnedKeyRing});
 if(response?.name!==name||response.protectionLevel!=="HSM"||response.verifiedDigestCrc32c!==true||typeof response.signature!=="string"||response.signature.length>100||typeof response.signatureCrc32c!=="string")throw fail();
 const der=Buffer.from(response.signature,"base64");
 if(der.toString("base64")!==response.signature||String(crc32c(der))!==response.signatureCrc32c)throw fail();
 return assembleStandardAgentSignature(signing,der);
 }catch{throw fail();}
}
