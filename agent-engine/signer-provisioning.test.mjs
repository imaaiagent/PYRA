import test from "node:test";
import assert from "node:assert/strict";
import {Wallet,ZeroAddress,id} from "ethers";
import {requestDedicatedSigner,provisionRequestedSigner,signerProvisionMessage,readBoundSigner,inspectBoundSignerIsolation,inspectOperatorPaymentConflicts} from "./signer-provisioning.mjs";
async function fixture(){
 const wallet=Wallet.createRandom(),owner=wallet.address.toLowerCase(),operator=Wallet.createRandom().address.toLowerCase(),vaultAddress="0x"+"11".repeat(20),now=1700000000,agentId="2",expiresAt=now+60;
 const keyRing="projects/verion-test/locations/us-east1/keyRings/pilot";
 const env={SIGNER_PROVISIONING_KEY_RING:keyRing,SIGNER_PROVISIONING_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner,ROBINHOOD_VAULT_ADDRESS:vaultAddress};
 const signature=await wallet.signMessage(signerProvisionMessage({agentId,owner,vaultAddress,keyRing,expiresAt}));
 const state={queries:[],calls:0,owner,operator:ZeroAddress,row:{agent_id:agentId,owner,vault:vaultAddress,request_id:id(["verion-signer-v1","4663",vaultAddress,agentId,owner].join(":")),expires_at:String(expiresAt),signature,key_ring:keyRing,state:"requested"}};
 const query=async(sql,args)=>{state.queries.push({sql,args});if(sql.startsWith("SELECT"))return {rows:[state.row]};return {rowCount:1};};
 const pool={query,connect:async()=>({query,release(){}})};
 const provider={getNetwork:async()=>({chainId:4663n}),getCode:async()=>"0x"};
 const vault={getAddress:async()=>vaultAddress,agents:async()=>({owner:state.owner,operator:state.operator})};
 const keyRef="verion-"+Buffer.from(state.row.request_id.slice(2),"hex").toString("base64url"),keyVersionResource=keyRing+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1";
 const adapter={createOrGet:async x=>{state.calls++;assert.equal(x.requestId,state.row.request_id);assert.equal(x.keyRing,keyRing);return {address:operator,keyRef,keyVersionResource};}};
 return {state,owner,operator,keyRef,keyVersionResource,keyRing,args:{pool,provider,vault,env},request:{input:{agentId,expiresAt,signature},sessionOwner:owner,now},provision:{agentId,adapter,clock:()=>now}};
}
test("owner signed request is bound to chain vault and agent, and cannot grant payment authority",async()=>{const f=await fixture();const r=await requestDedicatedSigner({...f.args,...f.request});assert.equal(r.status,"requested");assert.equal(r.paymentAuthorized,false);assert.equal(f.state.calls,0);assert.equal(f.state.queries.length,1);assert.equal(f.state.queries[0].args[3],f.state.row.request_id);await assert.rejects(requestDedicatedSigner({...f.args,...f.request,input:{...f.request.input,agentId:"3"}}));});
test("disabled release, wrong owner, existing operator and wrong chain reject before storage",async()=>{for(const change of [f=>{f.args.env.SIGNER_PROVISIONING_PILOT_ENABLED="false";},f=>{f.args.env.NATIVE_AUTONOMOUS_EXECUTION_ENABLED="true";},f=>{f.state.owner=f.operator;},f=>{f.state.operator=f.operator;},f=>{f.args.provider.getNetwork=async()=>({chainId:1n});}]){const f=await fixture();change(f);await assert.rejects(requestDedicatedSigner({...f.args,...f.request}));assert.equal(f.state.queries.length,0);}});
test("idempotent adapter result stores only opaque reference and public address, not readiness",async()=>{const f=await fixture();const r=await provisionRequestedSigner({...f.args,...f.provision});assert.equal(r.operatorAddress,f.operator);assert.equal(r.signerReady,false);assert.equal(r.paymentAuthorized,false);assert.deepEqual(f.state.queries.find(x=>x.sql.startsWith("UPDATE")).args,["2",f.operator,f.keyRef,f.keyVersionResource,f.keyRing]);f.state.row.state="provisioned";assert.equal((await provisionRequestedSigner({...f.args,...f.provision})).status,"unchanged");assert.equal(f.state.calls,1);});
test("provider failures, key material, changed owner and expiry fail closed",async()=>{for(const change of [f=>{f.provision.adapter.createOrGet=async()=>{throw Error("sensitive provider data");};},f=>{f.provision.adapter.createOrGet=async()=>({address:f.operator,keyRef:"kms-key-2",privateKey:"secret"});},f=>{f.provision.adapter.createOrGet=async()=>({address:f.operator,keyRef:"a".repeat(64)});},f=>{f.provision.adapter.createOrGet=async()=>{f.state.owner=f.operator;return {address:f.operator,keyRef:f.keyRef,keyVersionResource:f.keyVersionResource};};},f=>{f.provision.clock=()=>1700000061;}]){const f=await fixture();change(f);await assert.rejects(provisionRequestedSigner({...f.args,...f.provision}),{message:"Signer provisioning rejected or unavailable"});assert.equal(f.state.queries.at(-1).sql,"ROLLBACK");assert.equal(f.state.queries.some(x=>x.sql.startsWith("UPDATE")),false);}});

test("signed ring changes and legacy requests cannot provision or silently rebind",async()=>{for(const change of [f=>{f.args.env.SIGNER_PROVISIONING_KEY_RING=f.keyRing+"-other";},f=>{f.state.row.key_ring=null;},f=>{delete f.args.env.SIGNER_PROVISIONING_KEY_RING;}]){const f=await fixture();change(f);await assert.rejects(provisionRequestedSigner({...f.args,...f.provision}));assert.equal(f.state.calls,0);}const f=await fixture();f.args.env.SIGNER_PROVISIONING_KEY_RING=f.keyRing+"-other";await assert.rejects(requestDedicatedSigner({...f.args,...f.request}));assert.equal(f.state.queries.length,0);});
test("provider cannot substitute a different full resource, even with the same address",async()=>{const f=await fixture();f.provision.adapter.createOrGet=async()=>({address:f.operator,keyRef:f.keyRef,keyVersionResource:f.keyVersionResource.replace("/1","/2")});await assert.rejects(provisionRequestedSigner({...f.args,...f.provision}));assert.equal(f.state.queries.at(-1).sql,"ROLLBACK");});

async function boundFixture(){
 const f=await fixture();Object.assign(f.state.row,{state:"provisioned",operator_address:f.operator,key_ref:f.keyRef,key_version_resource:f.keyVersionResource});f.state.operator=f.operator;
 f.args.provider.getBlock=async()=>({number:100,hash:"canonical"});
 return f;
}
test("bound signer read requires persisted identity and canonical owner/operator match, grants no authorization",async()=>{
 const f=await boundFixture(),result=await readBoundSigner({...f.args,agentId:"2",sessionOwner:f.owner});
 assert.equal(result.binding.keyVersionResource,f.keyVersionResource);assert.equal(result.binding.operatorAddress,f.operator);assert.equal(result.checkedBlock,100);assert.equal(result.paymentAuthorized,false);assert.equal(result.signerReady,false);
 assert.equal(f.state.queries.length,1);assert.match(f.state.queries[0].sql,/WHERE agent_id=\$1 AND owner=\$2 AND vault=\$3/);assert.deepEqual(f.state.queries[0].args,["2",f.owner,f.state.row.vault]);assert.equal(f.state.calls,0);assert.equal(JSON.stringify(result).includes(f.state.row.signature),false);
});
test("bound signer read rejects mismatched owner, operator, cloud identity, reorg and non-pilot access",async()=>{
 for(const change of [f=>{f.state.owner=f.operator;},f=>{f.state.operator=ZeroAddress;},f=>{f.state.row.key_version_resource=f.keyVersionResource.replace("/1","/2");},f=>{f.state.row.key_ring=null;},f=>{f.state.row.agent_id="3";},f=>{f.state.row.owner=f.operator;},f=>{f.args.env.SIGNER_PROVISIONING_KEY_RING=f.keyRing+"-other";},f=>{f.args.env.EXTERNAL_AGENT_ACCESS_MODE="public";},f=>{f.args.provider.getCode=async()=>"0x6000";},f=>{f.args.provider.getNetwork=async()=>({chainId:1n});},f=>{let n=0;f.args.provider.getBlock=async()=>({number:100,hash:String(n++)});}]){
  const f=await boundFixture();change(f);await assert.rejects(readBoundSigner({...f.args,agentId:"2",sessionOwner:f.owner}),{message:"Bound signer unavailable"});assert.equal(f.state.calls,0);
 }
});

test("isolation diagnostic is owner scoped, checks both payment paths and never authorizes signing",async()=>{
 const f=await boundFixture();const original=f.args.pool.query;
 f.args.pool.query=async(sql,args)=>{
  if(sql.startsWith("SELECT agent_id"))return original(sql,args);
  assert.match(sql,/payment_intents/);assert.match(sql,/local_settlement_attempts/);assert.match(sql,/native_settlement_reservations/);assert.match(sql,/j.payer_agent<>\$2 OR n.payer_agent<>\$2/);assert.deepEqual(args,[f.operator,"2"]);assert.match(sql,/^SELECT/);
  return {rows:[{cross_agent:false,unresolved:false}]};
 };
 f.args.provider.getTransactionCount=async(op,tag)=>{assert.equal(op,f.operator);assert.ok(["latest","pending"].includes(tag));return 4;};
 const a={...f.args,agentId:"2",sessionOwner:f.owner};
 assert.deepEqual(await inspectBoundSignerIsolation(a),{paymentAuthorized:false,signerReady:false,mode:"advisory",status:"no_known_conflict"});
 f.args.provider.getTransactionCount=async(op,tag)=>tag==="latest"?4:5;
 assert.equal((await inspectBoundSignerIsolation(a)).status,"operator_nonce_pending");
 f.args.provider.getTransactionCount=async()=>{throw Error("RPC unavailable");};
 assert.equal((await inspectBoundSignerIsolation(a)).status,"unavailable");
 f.args.provider.getTransactionCount=async()=>NaN;
 assert.equal((await inspectBoundSignerIsolation(a)).status,"unavailable");
 for(const [cross_agent,unresolved,status] of [[true,true,"cross_agent_conflict"],[false,true,"existing_payment_unresolved"],[true,false,"unavailable"],[null,false,"unavailable"]]){
  f.args.pool.query=async(sql,args)=>sql.startsWith("SELECT agent_id")?original(sql,args):{rows:[{cross_agent,unresolved}]};
  assert.equal((await inspectBoundSignerIsolation(a)).status,status);
 }
 f.state.owner=f.operator;assert.equal((await inspectBoundSignerIsolation(a)).status,"unavailable");assert.equal(f.state.calls,0);
});
test("invalid agent or operator rejected before isolation query",async()=>{
 const pool={query:async()=>{assert.fail("unexpected query");}};
 for(const [agentId,operator] of [["0","0x"+"11".repeat(20)],["2",ZeroAddress],["2","bad"]])await assert.rejects(inspectOperatorPaymentConflicts({pool,agentId,operator}));
});
