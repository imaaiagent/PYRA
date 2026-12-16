import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync} from "node:crypto";
import {computeAddress,id} from "ethers";
import {createGcpSignerProvider,crc32c} from "./gcp-signer-provider.mjs";
const ring="projects/verion-test/locations/us-east1/keyRings/pilot",owner="0x"+"11".repeat(20),vaultAddress="0x"+"22".repeat(20),algorithm="EC_SIGN_SECP256K1_SHA256";
const legacyInput={keyRing:ring,chainId:4663,agentId:"2",owner,vaultAddress,requestId:id(["verion-signer-v1","4663",vaultAddress,"2",owner].join(":"))};
function fixture({exists=false,conflict=false,curve="secp256k1",purpose="legacy_operator"}={}){
 const input=purpose==="standard_gas"?{keyRing:ring,chainId:4663,agentId:"2",owner,vaultAddress,requestId:id(["verion-standard-gas-v1","4663",vaultAddress,"2",owner].join(":"))}:legacyInput;
 const {publicKey}=generateKeyPairSync("ec",{namedCurve:curve}),pem=publicKey.export({format:"pem",type:"spki"}),jwk=publicKey.export({format:"jwk"});
 const address=curve==="secp256k1"?computeAddress("0x04"+Buffer.from(jwk.x,"base64url").toString("hex")+Buffer.from(jwk.y,"base64url").toString("hex")).toLowerCase():null;
 const keyId="verion-"+Buffer.from(input.requestId.slice(2),"hex").toString("base64url"),name=ring+"/cryptoKeys/"+keyId,version=name+"/cryptoKeyVersions/1";
 const state={exists,conflict,calls:[],key:{name,purpose:"ASYMMETRIC_SIGN",versionTemplate:{algorithm,protectionLevel:"HSM"},labels:{verion_request_a:input.requestId.slice(2,34),verion_request_b:input.requestId.slice(34),verion_chain:"4663"}},version:{name:version,algorithm,protectionLevel:"HSM",state:"ENABLED"},pub:{name:version,algorithm,protectionLevel:"HSM",pem,pemCrc32c:String(crc32c(pem))}};
 const response=(status,data)=>({status,ok:status>=200&&status<300,json:async()=>data});
 const fetchImpl=async(url,options)=>{
  assert.equal(options.redirect,"error");assert.equal(options.headers.Authorization,"Bearer test-token");assert.ok(options.signal);
  assert.ok(url.startsWith("https://cloudkms.googleapis.com/v1/"));
  const path=url.slice("https://cloudkms.googleapis.com/v1/".length);state.calls.push({path,method:options.method});
  if(options.method==="POST"){assert.equal(path,ring+"/cryptoKeys?cryptoKeyId="+keyId);assert.deepEqual(JSON.parse(options.body),{purpose:state.key.purpose,versionTemplate:state.key.versionTemplate,labels:state.key.labels});state.exists=true;return response(state.conflict?409:200,state.key);}
  if(path===name)return response(state.exists?200:404,state.key);
  if(path===version)return response(200,state.version);
  if(path===version+"/publicKey")return response(200,state.pub);
  throw Error("Unexpected endpoint");
 };
 const provider=createGcpSignerProvider({keyRing:ring,getAccessToken:async()=>"test-token",fetchImpl,purpose});
 return {state,provider,address,keyId,input};
}
test("CRC32C known vector",()=>assert.equal(crc32c("123456789"),0xe3069283));
test("creates a unique HSM key, derives address, then reuses it without new key creation",async()=>{
 const f=fixture(),expected={address:f.address,keyRef:f.keyId,keyVersionResource:ring+"/cryptoKeys/"+f.keyId+"/cryptoKeyVersions/1"};
 assert.deepEqual(await f.provider.createOrGet(legacyInput),expected);
 assert.deepEqual(await f.provider.createOrGet(legacyInput),expected);
 assert.equal(f.state.calls.filter(c=>c.method==="POST").length,1);
 assert.ok(f.state.calls.every(c=>!c.path.includes("asymmetricSign")));
 assert.deepEqual(Object.keys(f.provider),["createOrGet"]);
});
test("create conflict resolves via deterministic resource without new key ID",async()=>{const f=fixture({conflict:true});assert.equal((await f.provider.createOrGet(legacyInput)).keyRef,f.keyId);assert.equal(f.state.calls.filter(c=>c.method==="POST").length,1);});
test("wrong binding, HSM metadata, version, checksum or key curve fail closed",async()=>{
 for(const mutate of [f=>{f.state.key.labels.verion_request_a="other";},f=>{f.state.key.versionTemplate.protectionLevel="SOFTWARE";},f=>{f.state.version.state="DISABLED";},f=>{f.state.version.importJob="import";},f=>{f.state.pub.name="other";},f=>{f.state.pub.pemCrc32c="0";}]){
 const f=fixture({exists:true});mutate(f);await assert.rejects(f.provider.createOrGet(legacyInput),{message:"KMS signer provisioning unavailable or invalid"});assert.equal(f.state.calls.filter(c=>c.method==="POST").length,0);
 }
 const f=fixture({exists:true,curve:"prime256v1"});await assert.rejects(f.provider.createOrGet(legacyInput));const g=fixture();await assert.rejects(g.provider.createOrGet({...legacyInput,agentId:"3"}));assert.equal(g.state.calls.length,0);
});
test("bad ring, token or provider errors do not expose credentials",async()=>{
 assert.throws(()=>createGcpSignerProvider({keyRing:"https://evil.example",getAccessToken:async()=>"token"}));
 const p=createGcpSignerProvider({keyRing:ring,getAccessToken:async()=>{throw Error("secret");},fetchImpl:async()=>{throw Error("unexpected");}});
 await assert.rejects(p.createOrGet(legacyInput),{message:"KMS signer provisioning unavailable or invalid"});
});

test("mismatched pinned key ring rejects before any cloud request",async()=>{const f=fixture();await assert.rejects(f.provider.createOrGet({...legacyInput,keyRing:ring+"-other"}));assert.equal(f.state.calls.length,0);});

test("standard gas namespace uses separate deterministic resource and rejects legacy input before provider call",async()=>{const f=fixture({purpose:"standard_gas"}),legacy=fixture();assert.notEqual(f.keyId,legacy.keyId);await assert.rejects(f.provider.createOrGet(legacyInput));assert.equal(f.state.calls.length,0);const result=await f.provider.createOrGet(f.input);assert.equal(result.keyRef,f.keyId);assert.deepEqual(await f.provider.createOrGet(f.input),result);assert.equal(f.state.calls.filter(c=>c.method==="POST").length,1);await assert.rejects(legacy.provider.createOrGet(f.input));assert.equal(legacy.state.calls.length,0);});
