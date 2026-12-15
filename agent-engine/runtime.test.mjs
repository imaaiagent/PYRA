import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {runtimeMessage,configureRuntime,assessFunding,runRuntimeBatch,runtimeCaseHistory,analyzeCaseMemory} from "./runtime.mjs";
const owner=Wallet.createRandom(),operator=Wallet.createRandom();
const config={agentId:"1",name:"Nova",profile:"observer",capitalReserveWei:"100",gasReserveWei:"1000000",maxGasWei:"500000",minProfitWei:"20",computeEstimateWei:"10",enabled:true,expiresAt:1700000200};
const input={config,balanceWei:1000n,gasBalanceWei:2000000n,gasPriceWei:2n,owner:owner.address,operator:operator.address};
test("funded agent observes without payment authorization",()=>{const r=assessFunding(input);assert.equal(r.state,"observing");assert.equal(r.gasEstimateWei,"300000");assert.equal(r.paymentAuthorized,false);});
test("insufficient capital pauses",()=>assert.ok(assessFunding({...input,balanceWei:99n}).reasons.includes("capital_below_reserve")));
test("insufficient gas pauses",()=>assert.ok(assessFunding({...input,gasBalanceWei:1n}).reasons.includes("gas_wallet_below_reserve")));
test("gas cap enforced",()=>assert.ok(assessFunding({...input,gasPriceWei:4n}).reasons.includes("gas_cap_exceeded")));
test("missing quote pauses",()=>assert.ok(assessFunding({...input,gasPriceWei:null}).reasons.includes("gas_quote_unavailable")));
test("owner is not a dedicated operator",()=>assert.ok(assessFunding({...input,operator:owner.address}).reasons.includes("dedicated_operator_required")));
test("owner disable pauses",()=>assert.equal(assessFunding({...input,config:{...config,enabled:false}}).state,"paused"));
const provider={getNetwork:async()=>({chainId:4663n})},vault={agents:async()=>({owner:owner.address})};
test("owner-signed configuration accepted",async()=>{const signature=await owner.signMessage(runtimeMessage(config));const r=await configureRuntime({query:async()=>({rowCount:1})},provider,vault,{...config,signature},1700000000);assert.equal(r.paymentAuthorized,false);});
test("wrong signer cannot configure",async()=>{const signature=await operator.signMessage(runtimeMessage(config));await assert.rejects(configureRuntime({},provider,vault,{...config,signature},1700000000),/Owner signature/);});
test("stale config rejected",async()=>{const signature=await owner.signMessage(runtimeMessage(config));await assert.rejects(configureRuntime({query:async()=>({rowCount:0})},provider,vault,{...config,signature},1700000000),/Stale/);});
test("gas reserve cannot be smaller than gas cap",()=>assert.throws(()=>runtimeMessage({...config,gasReserveWei:"1"}),/Gas reserve/));

function batchFixture({balance=1000n,actualOwner=owner.address,rows=true,inserted=true}={}){
 const saved=[];
 const pool={query:async(sql,args)=>{
  if(sql.includes("FROM nevo_robinhood.runtime_profiles"))return {rows:rows?[{agent_id:"1",owner:owner.address,config:{...config,profile:"analyst"}}]:[]};
  if(sql.includes("JOIN nevo_robinhood.runtime_profiles")){assert.deepEqual(args,["1",2,owner.address]);return {rows:[]};}
  if(sql.includes("FROM nevo_robinhood.open_listings"))return {rows:[{id:"job1",reward_wei:"400000",payer_agent:"2"},{id:"job2",reward_wei:"100",payer_agent:"3"}]};
  if(sql.includes("INSERT INTO nevo_robinhood.runtime_activity")){if(inserted)saved.push(JSON.parse(args[2]));return {rowCount:inserted?1:0};}
  if(sql.startsWith("UPDATE nevo_robinhood.runtime_activity SET report=jsonb_set")){assert.equal(args[0],"1");assert.equal(args[1],2);saved[0].investigation.inference=JSON.parse(args[2]);return {rowCount:1};}
  throw Error("Unexpected SQL");
 }};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>({number:42,hash:"0x1234"}),getFeeData:async()=>({gasPrice:2n}),getBalance:async()=>2000000n};
 const vault={agents:async()=>({owner:actualOwner,operator:operator.address,balance})};
 return {pool,provider,vault,saved,now:600000};
}
test("investigations persist evidence and profitable findings without execution",async()=>{
 const f=batchFixture();assert.equal(await runRuntimeBatch(f),1);
 const r=f.saved[0];assert.equal(r.investigation.caseId,"agent-1-slot-2");
 assert.equal(r.investigation.directive,"evaluate_profitable_listings");
 assert.deepEqual(r.investigation.evidence,{blockNumber:42,blockHash:"0x1234",listingCount:2});
 assert.equal(r.investigation.findings.profitableListings,1);
 assert.equal(r.investigation.executionAuthorized,false);assert.equal(r.paymentAuthorized,false);
});
test("blocked investigations record funding and ownership failures",async()=>{
 const f=batchFixture({balance:99n,actualOwner:operator.address});await runRuntimeBatch(f);
 const r=f.saved[0];assert.equal(r.investigation.status,"blocked");
 assert.ok(r.investigation.findings.blockingReasons.includes("capital_below_reserve"));
 assert.ok(r.investigation.findings.blockingReasons.includes("owner_changed"));
 assert.equal(r.investigation.evidence.listingCount,0);assert.equal(r.investigation.executionAuthorized,false);
});
test("idle runtime skips block and fee requests",async()=>{
 const f=batchFixture({rows:false});f.provider.getBlock=async()=>{throw Error("Unexpected RPC")};f.provider.getFeeData=f.provider.getBlock;
 assert.equal(await runRuntimeBatch(f),0);assert.equal(f.saved.length,0);
});

test("case history is bounded, scoped to agent and read only",async()=>{
 const row={slot:"2",investigation:{caseId:"agent-1-slot-2"},created_at:"2026-12-02T00:00:00Z"};
 const pool={query:async(sql,args)=>{assert.match(sql,/^SELECT /);assert.match(sql,/agent_id=\$1/);assert.match(sql,/ORDER BY slot DESC LIMIT 30/);assert.deepEqual(args,["1"]);return {rows:[row]};}};
 assert.deepEqual(await runtimeCaseHistory(pool,"1"),{agentId:"1",cases:[row],mode:"observed_history",paymentAuthorized:false});
});
test("invalid case history agent IDs rejected before database query",async()=>{
 for(const id of ["0","-1","01","1 OR 1=1",(2n**256n).toString()])await assert.rejects(runtimeCaseHistory({query:async()=>{throw Error("Unexpected query");}},id),/Invalid integer/);
});

test("memory identifies recurring blockers and changes in profitable listings",()=>{
 const previous={caseId:"previous",findings:{blockingReasons:["gas_insufficient"],profitableListings:3}};
 const current={status:"blocked",findings:{blockingReasons:["gas_insufficient","capital_below_reserve"],profitableListings:0}};
 const result=analyzeCaseMemory(current,[previous]);
 assert.equal(result.previousCaseId,"previous");assert.equal(result.profitableListingDelta,-3);
 assert.deepEqual(result.recurringBlockers,["gas_insufficient"]);assert.equal(result.recommendation,"resolve_funding_or_policy");
 assert.equal(result.modelCalled,false);assert.equal(result.paymentAuthorized,false);
});
test("memory starts empty and limits historical context to ten records",()=>{
 const current={status:"reviewed",findings:{blockingReasons:[],profitableListings:1}};
 const empty=analyzeCaseMemory(current,[]);assert.equal(empty.previousCaseId,null);assert.equal(empty.profitableListingDelta,null);
 assert.equal(empty.recommendation,"review_eligible_listings");
 assert.equal(analyzeCaseMemory(current,Array(15).fill(current)).priorCases,10);
});

const brainEnv={INFERENCE_BRAIN_ENABLED:"true",INFERENCE_FUNDING_ENABLED:"true",INFERENCE_PROVIDER_COST_READY:"true"};
test("runtime persists evidence before invoking eligible AI brain and stores analysis",async()=>{
 const f=batchFixture();let calls=0;
 await runRuntimeBatch({...f,env:brainEnv,brain:async(args)=>{
  calls++;assert.equal(f.saved.length,1);assert.equal(args.agentId,"1");assert.equal(args.slot,2);
  assert.equal(args.investigation.status,"reviewed");
  return {state:"settled",analysis:"Mock analysis",chargedWei:"50",modelCalled:true,paymentAuthorized:false};
 }});
 assert.equal(calls,1);assert.equal(f.saved[0].investigation.inference.analysis,"Mock analysis");
 assert.equal(f.saved[0].investigation.inference.chargedWei,"50");assert.equal(f.saved[0].paymentAuthorized,false);
});
test("disabled, blocked and duplicate runtime cases do not invoke AI brain",async()=>{
 for(const [options,env] of [[{},{}],[{balance:99n},brainEnv],[{inserted:false},brainEnv]]){
  const f=batchFixture(options);await runRuntimeBatch({...f,env,brain:async()=>{throw Error("Unexpected brain invocation");}});
 }
});

test("browser lowercase vault signature matches backend checksum address on Robinhood",async()=>{
 const address=process.env.ROBINHOOD_VAULT_ADDRESS.toLowerCase();
 const b={...config,enabled:false};
 const message=["VERION self-funded runtime (advisory only; no payment approval)","Chain: 4663","Vault: "+address,"Agent: "+b.agentId,"Name: "+b.name,"Profile: "+b.profile,"Capital reserve wei: "+b.capitalReserveWei,"Gas reserve wei: "+b.gasReserveWei,"Max gas wei: "+b.maxGasWei,"Minimum profit wei: "+b.minProfitWei,"Compute estimate wei: "+b.computeEstimateWei,"Enabled: "+b.enabled,"Signature expiry: "+b.expiresAt].join("\n");
 assert.equal(runtimeMessage(b),message);
 const signature=await owner.signMessage(message);
 const result=await configureRuntime({query:async()=>({rowCount:1})},provider,vault,{...b,signature},1700000000);
 assert.equal(result.enabled,false);assert.equal(result.paymentAuthorized,false);
 await assert.rejects(configureRuntime({}, {getNetwork:async()=>({chainId:99901n})},vault,{...b,signature},1700000000),/Wrong chain/);
});

import {observationPilotAllowed,configureObservationPilot} from "./runtime.mjs";
const observationEnv={RUNTIME_OBSERVATION_PILOT_ENABLED:"true",RUNTIME_OBSERVATION_PILOT_AGENT_ID:"1",RUNTIME_OBSERVATION_PILOT_OWNER:owner.address,EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner.address};
test("observation pilot requires exact agent and owner and blocks execution or paid features",()=>{assert.equal(observationPilotAllowed(owner.address,"1",observationEnv),true);assert.equal(observationPilotAllowed(operator.address,"1",observationEnv),false);assert.equal(observationPilotAllowed(owner.address,"2",observationEnv),false);for(const flag of ["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_EXECUTION_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","INFERENCE_BRAIN_ENABLED","EXTERNAL_AGENT_ENABLED","HOSTED_PAYER_ENABLED","HOSTED_RUNNER_ENABLED","EXTERNAL_RUNNER_BIDDING_ENABLED"])assert.equal(observationPilotAllowed(owner.address,"1",{...observationEnv,[flag]:"true"}),false,flag);});
test("observation pilot binds signature to session and on-chain owner",async()=>{const signature=await owner.signMessage(runtimeMessage(config));const args={pool:{query:async()=>({rowCount:1})},provider,vault,input:{...config,signature},sessionOwner:owner.address,env:observationEnv,now:1700000000};assert.equal((await configureObservationPilot(args)).paymentAuthorized,false);await assert.rejects(configureObservationPilot({...args,input:{...args.input,profile:"analyst"}}),/Restricted observation/);await assert.rejects(configureObservationPilot({...args,input:{...args.input,signature:await operator.signMessage(runtimeMessage(config))}}),/Owner session mismatch/);await assert.rejects(configureObservationPilot({...args,sessionOwner:operator.address}),/Restricted observation/);});
