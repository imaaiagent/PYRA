const origin="https://cloudkms.googleapis.com/v1/";
const ringPattern=/^projects\/[a-z0-9-]{1,63}\/locations\/[a-z0-9-]{1,63}\/keyRings\/[A-Za-z0-9_-]{1,63}$/;
const required=["cloudkms.keyRings.get","cloudkms.cryptoKeys.create","cloudkms.cryptoKeys.get","cloudkms.cryptoKeyVersions.get","cloudkms.cryptoKeyVersions.viewPublicKey"];
const forbidden=["cloudkms.cryptoKeyVersions.useToSign","cloudkms.cryptoKeyVersions.useToDecrypt","cloudkms.cryptoKeyVersions.destroy","cloudkms.cryptoKeyVersions.update","cloudkms.cryptoKeyVersions.create","cloudkms.cryptoKeyVersions.import","cloudkms.cryptoKeys.update","cloudkms.cryptoKeys.setIamPolicy","cloudkms.keyRings.setIamPolicy","cloudkms.importJobs.create"];
const baseline={mode:"read_only",signerReady:false,paymentAuthorized:false};
// IAM permission tests are advisory, not proof that a principal lacks permissions
// at individual keys or under conditional policies. Never use as an execution gate.
export async function inspectCloudProvisioner({keyRing,getAccessToken,fetchImpl=globalThis.fetch}={}){
 if(typeof keyRing!=="string"||!ringPattern.test(keyRing)||typeof getAccessToken!=="function"||typeof fetchImpl!=="function")return {...baseline,status:"invalid_configuration"};
 try{
  const token=await getAccessToken();
  if(typeof token!=="string"||token.length<1||token.length>8192||!/^[-A-Za-z0-9._~+/=]+$/.test(token))return {...baseline,status:"credential_unavailable"};
  async function read(suffix="",body){
   const r=await fetchImpl(origin+keyRing+suffix,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(10000)});
   if(!r.ok){if(r.status===401||r.status===403)return {error:"access_denied"};if(r.status===404)return {error:"resource_unavailable"};return {error:"cloud_unavailable"};}
   return {data:await r.json()};
  }
  const ring=await read();
  if(ring.error)return {...baseline,status:ring.error};
  if(ring.data?.name!==keyRing)return {...baseline,status:"resource_mismatch"};
  const requested=[...required,...forbidden],iam=await read(":testIamPermissions",{permissions:requested});
  if(iam.error)return {...baseline,status:iam.error};
  if(!iam.data||typeof iam.data!=="object"||Array.isArray(iam.data))return {...baseline,status:"invalid_response"};
  const permissions=iam.data.permissions??[];
  if(!Array.isArray(permissions)||permissions.some(p=>!requested.includes(p))||new Set(permissions).size!==permissions.length)return {...baseline,status:"invalid_response"};
  const missingPermissions=required.filter(p=>!permissions.includes(p)),excessPermissions=forbidden.filter(p=>permissions.includes(p));
  const status=excessPermissions.length?"excess_permissions":missingPermissions.length?"missing_permissions":"ring_permissions_observed";
  return {...baseline,status,keyRing,missingPermissions,excessPermissions,requiresIndependentIamReview:true};
 }catch{return {...baseline,status:"cloud_unavailable"};}
}
