import {getAddress,id,getBytes,ZeroAddress} from "ethers";
import {crc32c} from "./gcp-signer-provider.mjs";
import {isolatedSettlementDigest,assembleIsolatedSettlement} from "./isolated-signature.mjs";
const reject=()=>Error("Invalid isolated KMS signing envelope");
const ringPattern=/^projects\/[a-z0-9-]{1,63}\/locations\/[a-z0-9-]{1,63}\/keyRings\/[A-Za-z0-9_-]{1,63}$/;
const agentPattern=/^[1-9][0-9]{0,77}$/;
function address(s){const a=getAddress(s).toLowerCase();if(a===ZeroAddress)throw reject();return a;}
function validateBinding(binding,expected,pinnedKeyRing){
 if(!ringPattern.test(pinnedKeyRing)||binding?.state!=="provisioned"||binding.chainId!==4663||typeof binding.agentId!=="string"||!agentPattern.test(binding.agentId)||BigInt(binding.agentId)>=2n**256n||BigInt(binding.agentId)!==expected.payer)throw reject();
 const owner=address(binding.owner),vault=address(binding.vault),operator=address(binding.operatorAddress);
 if(vault!==address(expected.vault)||operator!==address(expected.operator)||operator===owner)throw reject();
 const requestId=id(["verion-signer-v1","4663",vault,binding.agentId,owner].join(":"));
 const keyRef="verion-"+Buffer.from(requestId.slice(2),"hex").toString("base64url");
 const name=pinnedKeyRing+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1";
 if(binding.requestId!==requestId||binding.keyRef!==keyRef||binding.keyVersionResource!==name)throw reject();
 return name;
}
// Pure protocol boundary only. No network transport or credentials.
// Binding and expected transaction must be loaded from trusted, locked state.
// A durable, independently verified full key resource is mandatory, not a client input.
export function buildKmsSettlementRequest({binding,expected,unsigned,pinnedKeyRing}){
 try{
  const name=validateBinding(binding,expected,pinnedKeyRing);
  const digest=Buffer.from(getBytes(isolatedSettlementDigest(unsigned,expected)));
  return {name,body:{digest:{sha256:digest.toString("base64")},digestCrc32c:String(crc32c(digest))}};
 }catch{throw reject();}
}
export function verifyKmsSettlementResponse({binding,expected,unsigned,pinnedKeyRing,response}){
 try{
  const {name}=buildKmsSettlementRequest({binding,expected,unsigned,pinnedKeyRing});
  if(response?.name!==name||response.protectionLevel!=="HSM"||response.verifiedDigestCrc32c!==true||typeof response.signature!=="string"||response.signature.length>100||typeof response.signatureCrc32c!=="string")throw reject();
  const der=Buffer.from(response.signature,"base64");
  if(der.toString("base64")!==response.signature||String(crc32c(der))!==response.signatureCrc32c)throw reject();
  return assembleIsolatedSettlement(unsigned,der,expected);
 }catch{throw reject();}
}
