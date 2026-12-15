import test from "node:test";
import assert from "node:assert/strict";
import {inspectCloudProvisioner} from "./gcp-cloud-preflight.mjs";
const keyRing="projects/verion-test/locations/us-east1/keyRings/pilot";
function fixture(){
 const state={calls:[],ring:{name:keyRing},ringStatus:200,iamStatus:200,permissions:null};
 const response=(status,data)=>({status,ok:status===200,json:async()=>data});
 const args={keyRing,getAccessToken:async()=>"test-token",fetchImpl:async(url,opts)=>{
  state.calls.push({url,method:opts.method});assert.equal(opts.redirect,"error");assert.ok(opts.signal);assert.equal(opts.headers.Authorization,"Bearer test-token");
  if(url==="https://cloudkms.googleapis.com/v1/"+keyRing){assert.equal(opts.method,"GET");assert.equal(opts.body,undefined);return response(state.ringStatus,state.ring);}
  assert.equal(url,"https://cloudkms.googleapis.com/v1/"+keyRing+":testIamPermissions");assert.equal(opts.method,"POST");
  const p=JSON.parse(opts.body).permissions;assert.ok(p.includes("cloudkms.cryptoKeys.create"));assert.ok(p.includes("cloudkms.cryptoKeyVersions.useToSign"));
  return response(state.iamStatus,{permissions:state.permissions??p.slice(0,5)});
 }};
 return {state,args};
}
test("only key ring GET and IAM permission inspection; never create or sign",async()=>{
 const f=fixture(),r=await inspectCloudProvisioner(f.args);assert.equal(r.status,"ring_permissions_observed");assert.equal(r.requiresIndependentIamReview,true);assert.equal(r.paymentAuthorized,false);assert.equal(r.signerReady,false);assert.equal(f.state.calls.length,2);assert.equal(JSON.stringify(r).includes("test-token"),false);
});
test("permission excess, missing permission and malformed response fail closed",async()=>{
 for(const [p,status] of [[["cloudkms.cryptoKeyVersions.useToSign"],"excess_permissions"],[[],"missing_permissions"],[["unexpected"],"invalid_response"],[["cloudkms.keyRings.get","cloudkms.keyRings.get"],"invalid_response"]]){const f=fixture();f.state.permissions=p;assert.equal((await inspectCloudProvisioner(f.args)).status,status);}
});
test("wrong resource, missing ring, authorization and provider errors stop inspection",async()=>{
 for(const [change,status] of [[f=>f.state.ring={name:keyRing+"-other"},"resource_mismatch"],[f=>f.state.ringStatus=404,"resource_unavailable"],[f=>f.state.ringStatus=403,"access_denied"],[f=>f.state.ringStatus=429,"cloud_unavailable"]]){const f=fixture();change(f);assert.equal((await inspectCloudProvisioner(f.args)).status,status);assert.equal(f.state.calls.length,1);}
 const f=fixture();f.args.getAccessToken=async()=>{throw Error("secret-token");};const r=await inspectCloudProvisioner(f.args);assert.equal(r.status,"cloud_unavailable");assert.equal(JSON.stringify(r).includes("secret-token"),false);assert.equal(f.state.calls.length,0);
});
test("invalid configuration or credentials never reach cloud",async()=>{
 const f=fixture();assert.equal((await inspectCloudProvisioner({...f.args,keyRing:"https://evil.example"})).status,"invalid_configuration");assert.equal((await inspectCloudProvisioner({...f.args,getAccessToken:async()=>"bad\ntoken"})).status,"credential_unavailable");assert.equal(f.state.calls.length,0);
});
