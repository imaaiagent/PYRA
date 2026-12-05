import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {normalizeEnrollment,enrollmentMessage,readEnrollment,configureEnrollment} from "./agent-capability-preferences.mjs";
const owner=Wallet.createRandom(),other=Wallet.createRandom(),now=1800000000;
function fixture(){
 let row=null,currentOwner=owner.address;const calls=[];
 const query=async(sql,args)=>{
  calls.push(sql);
  if(sql.startsWith("SELECT"))return {rows:row?[{...row}]:[]};
  if(sql.startsWith("INSERT")){if(row)return {rowCount:0};row={owner:args[1],capabilities:JSON.parse(args[2]),revision:1};return {rowCount:1};}
  if(sql.startsWith("UPDATE")){if(!row||row.revision!==args[3])return {rowCount:0};row={owner:args[1],capabilities:JSON.parse(args[2]),revision:row.revision+1};return {rowCount:1};}
  return {rows:[]};
 };
 return {calls,pool:{query,connect:async()=>({query,release(){}})},provider:{getNetwork:async()=>({chainId:99901n})},vault:{agents:async()=>({owner:currentOwner})},transfer:a=>{currentOwner=a;}};
}
const base={agentId:"1",revision:0,expiresAt:now+200,capabilities:["v4_trading_analysis_report","chain_snapshot"]};
const signed=async(input=base,w=owner)=>({...input,signature:await w.signMessage(enrollmentMessage(input))});
test("owner saves sorted preferences without execution or payment rights",async()=>{
 const f=fixture();
 const read=await readEnrollment(f.pool,f.provider,f.vault,owner.address,"1",{});
 assert.equal(read.revision,0);assert.deepEqual(read.capabilities,[]);assert.equal(read.directory.capabilities.length,14);
 const out=await configureEnrollment(f.pool,f.provider,f.vault,owner.address,await signed(),now);
 assert.deepEqual(out.capabilities,["chain_snapshot","v4_trading_analysis_report"]);assert.equal(out.revision,1);
 assert.equal(out.executionAuthorized,false);assert.equal(out.paymentAuthorized,false);
 const saved=await readEnrollment(f.pool,f.provider,f.vault,owner.address,"1",{});
 assert.deepEqual(saved.capabilities,out.capabilities);
 assert.equal(saved.directory.capabilities.find(c=>c.type==="v4_trading_analysis_report").assignmentEnabled,false);
 await assert.rejects(configureEnrollment(f.pool,f.provider,f.vault,owner.address,await signed(),now),/Stale enrollment/);
 const cleared=await configureEnrollment(f.pool,f.provider,f.vault,owner.address,await signed({...base,revision:1,capabilities:[]}),now);
 assert.deepEqual(cleared.capabilities,[]);assert.equal(cleared.revision,2);
});
test("reject unknown and duplicate capabilities, changed scope, wrong session and expired signature",async()=>{
 const f=fixture();
 for(const capabilities of [["unknown"],["chain_snapshot","chain_snapshot"]])assert.throws(()=>normalizeEnrollment({...base,capabilities}),/Invalid/);
 const b=await signed();
 await assert.rejects(configureEnrollment(f.pool,f.provider,f.vault,other.address,b,now),/Session owner signature/);
 await assert.rejects(configureEnrollment(f.pool,f.provider,f.vault,owner.address,{...b,capabilities:["chain_snapshot"]},now),/Session owner signature/);
 await assert.rejects(configureEnrollment(f.pool,f.provider,f.vault,owner.address,b,now+300),/Expired/);
 await assert.rejects(configureEnrollment(f.pool,f.provider,f.vault,other.address,await signed(base,other),now),/Current owner required/);
 assert.equal(f.calls.length,0);
});
test("ownership transfer hides former preferences and invalidates old owner writes",async()=>{
 const f=fixture();
 await configureEnrollment(f.pool,f.provider,f.vault,owner.address,await signed(),now);
 f.transfer(other.address);
 await assert.rejects(readEnrollment(f.pool,f.provider,f.vault,owner.address,"1"),/Current owner required/);
 await assert.rejects(configureEnrollment(f.pool,f.provider,f.vault,owner.address,await signed({...base,revision:1}),now),/Current owner required/);
 const read=await readEnrollment(f.pool,f.provider,f.vault,other.address,"1");
 assert.deepEqual(read.capabilities,[]);assert.equal(read.revision,1);
 const out=await configureEnrollment(f.pool,f.provider,f.vault,other.address,await signed({...base,revision:1,capabilities:["abi_codec_development"]},other),now);
 assert.equal(out.owner,other.address.toLowerCase());assert.equal(out.revision,2);
});
