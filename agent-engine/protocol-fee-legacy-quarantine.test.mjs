import test from "node:test";
import assert from "node:assert/strict";
import {Interface,id,keccak256} from "ethers";
import {verifyLegacyQuarantine,observeLegacyQuarantine} from "./protocol-fee-legacy-quarantine.mjs";
const ids=["21047f13-d947-4c7b-8f70-8514c8007726","7024bf13-0fe7-4769-8df4-580e583918b2"];
const overlaps=["router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals"];
const present=new Set(["privy_voucher_reservations","privy_voucher_handoffs","privy_execution_attempts","privy_execution_hashes","privy_execution_receipts","privy_production_consents","jobs",...overlaps]);
const guards=[["jobs","guard_privy_voucher_job"],["privy_voucher_reservations","guard_privy_voucher_reservation"],["privy_voucher_handoffs","guard_privy_voucher_handoff"],["privy_execution_attempts","guard_privy_voucher_reserved_attempt"],...overlaps.map(t=>[t,"guard_privy_voucher_overlap"])].map(([tab,name])=>({tab,name,enabled:"O"}));
function fixture({rowPatch={},conflict=false,disabled=false,chainId=4663n,deadline="100",headTimestamp=200}={}){
 let calls=0;
 const client={async query(sql,args){calls++;assert.match(sql,/^SELECT/);if(sql.includes("AS consistent"))return {rows:ids.map(job_id=>({job_id,status:"pending",unsigned:true,consistent:true,deadline,...rowPatch}))};if(sql.includes("pg_trigger"))return {rows:disabled?guards.slice(1):guards};return {rows:[{conflict}]};}};
 const provider={async getNetwork(){return {chainId}},async getBlock(n){return n==="latest"?{number:100}:{number:n,hash:"fixture",timestamp:headTimestamp}},async getCode(){return "0x6000"},async call(){throw Error("must not read settlement on unverified router")}};
 return {client,provider,present,approvedIds:ids,get calls(){return calls}};
}
test("quarantine is exact-scope and fails before reading unrelated job",async()=>{
 const f=fixture();
 for(const approvedIds of [[],[ids[0]],[ids[0],ids[0]],[ids[0],"other"],[...ids,"other"]])await assert.rejects(verifyLegacyQuarantine({...f,approvedIds}),/quarantine verification failed/);
 assert.equal(f.calls,0);
});
test("quarantine refuses missing journals, active/changed job, transaction conflict or disabled legacy guard",async()=>{
 for(const config of [{rowPatch:{status:"approved"}},{rowPatch:{unsigned:false}},{rowPatch:{consistent:false}},{conflict:true},{disabled:true}]){
  await assert.rejects(verifyLegacyQuarantine(fixture(config)),/quarantine verification failed/);
 }
 await assert.rejects(verifyLegacyQuarantine({...fixture(),present:new Set([...present].filter(t=>t!=="privy_execution_hashes"))}),/quarantine verification failed/);
});
test("quarantine refuses wrong chain, unexpired voucher, or unverified runtime bytecode",async()=>{
 for(const config of [{chainId:1n},{deadline:"200"},{deadline:"201"},{}])await assert.rejects(verifyLegacyQuarantine(fixture(config)),/quarantine verification failed/);
});

test("isolated success fixture verifies both exact job keys and fixed historical block; no database writes",async()=>{
 const f=fixture();const router="0x"+"12".repeat(20),code="0x6000",abi=new Interface(["function settled(bytes32) view returns(bool)"]);const seen=[];
 f.provider.call=async ({to,data,blockTag})=>{assert.equal(to,router);assert.equal(blockTag,88);seen.push(abi.decodeFunctionData("settled",data)[0]);return abi.encodeFunctionResult("settled",[false]);};
 const identity={router,routerCodeHash:keccak256(code)};
 assert.deepEqual(await observeLegacyQuarantine(f,identity),{jobIds:ids,block:88,blockHash:"fixture"});
 assert.deepEqual(seen,ids.map(j=>id("VERION_JOB_V1:"+j)));
 await assert.rejects(verifyLegacyQuarantine(f),/quarantine verification failed/);
 f.provider.call=async()=>abi.encodeFunctionResult("settled",[true]);
 await assert.rejects(observeLegacyQuarantine(f,identity),/quarantine verification failed/);
});
