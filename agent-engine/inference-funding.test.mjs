import test from "node:test";
import assert from "node:assert/strict";
import {Wallet} from "ethers";
import {fundingMessage,verifyFunding,creditVerifiedFunding,inferenceBudgetMessage,configureInferenceBudget,fundingAvailability,claimPublicFunding,prepareFundingDeposit} from "./inference-funding.mjs";
const owner=Wallet.createRandom(),recipient=Wallet.createRandom(),other=Wallet.createRandom();
const txHash="0x"+"11".repeat(32),blockHash="0x"+"22".repeat(32);
async function fixture(){
 const input={agentId:"1",txHash,recipient:recipient.address};
 const tx={hash:txHash,chainId:99901n,blockNumber:100,blockHash,from:owner.address,to:recipient.address,data:"0x",value:1000n};
 const receipt={hash:txHash,status:1,blockNumber:100,blockHash,from:owner.address,to:recipient.address};
 const provider={getNetwork:async()=>({chainId:99901n}),getTransaction:async()=>tx,getTransactionReceipt:async()=>receipt,getBlockNumber:async()=>111,getBlock:async()=>({hash:blockHash}),getCode:async()=>"0x"};
 const vault={agents:async()=>({owner:owner.address})};
 return {...input,signature:await owner.signMessage(fundingMessage(input)),provider,vault,tx,receipt};
}
test("verified deposit binds signed claim to agent, recipient and canonical receipt",async()=>{
 const f=await fixture();const r=await verifyFunding(f);
 assert.equal(r.amountWei,"1000");assert.equal(r.agentId,"1");assert.equal(r.sender,owner.address.toLowerCase());assert.equal(r.recipient,recipient.address.toLowerCase());assert.equal(r.blockHash,blockHash);
});
test("reject failed transaction and insufficient confirmations",async()=>{
 const f=await fixture();f.receipt.status=0;await assert.rejects(verifyFunding(f),/Unconfirmed/);
 f.receipt.status=1;f.provider.getBlockNumber=async()=>110;await assert.rejects(verifyFunding(f),/confirmations/);
});
test("reject wrong chain, recipient, calldata and zero value",async()=>{
 const f=await fixture();f.provider.getNetwork=async()=>({chainId:1n});await assert.rejects(verifyFunding(f),/Wrong chain/);
 f.provider.getNetwork=async()=>({chainId:99901n});f.tx.to=other.address;await assert.rejects(verifyFunding(f),/qualifying/);
 f.tx.to=recipient.address;f.tx.data="0x1234";await assert.rejects(verifyFunding(f),/qualifying/);
 f.tx.data="0x";f.tx.value=0n;await assert.rejects(verifyFunding(f),/qualifying/);
});
test("reject mismatched signer and changed agent ownership",async()=>{
 const f=await fixture();const original=f.signature;f.signature=await other.signMessage(fundingMessage(f));await assert.rejects(verifyFunding(f),/Sender signature/);
 f.signature=original;f.vault.agents=async(id,opts)=>({owner:opts?owner.address:other.address});await assert.rejects(verifyFunding(f),/ownership mismatch/);
});
test("reject changed canonical block and contract recipient",async()=>{
 const f=await fixture();f.provider.getBlock=async()=>({hash:"0x"+"33".repeat(32)});await assert.rejects(verifyFunding(f),/block changed/);
 f.provider.getBlock=async()=>({hash:blockHash});f.provider.getCode=async()=>"0x6000";await assert.rejects(verifyFunding(f),/externally owned/);
});
test("reject replay of signature against a different agent",async()=>{
 const f=await fixture();await assert.rejects(verifyFunding({...f,agentId:"2"}),/Sender signature/);
});

async function creditFixture({duplicate=false,profileOwner=owner.address,failUpdate=false}={}){
 const f=await fixture(),calls=[];
 const client={async query(sql,args){calls.push({sql,args});
 if(sql.startsWith("SELECT owner"))return {rows:[{owner:profileOwner}]};
 if(sql.startsWith("INSERT INTO nevo_engine.inference_funding"))return {rowCount:duplicate?0:1};
 if(sql.startsWith("UPDATE nevo_engine.inference_accounts")){if(failUpdate)throw Error("Database update failed");return {rows:[{available_wei:"1000",daily_limit_wei:"0"}]};}
 return {rows:[],rowCount:1};
 },release(){calls.push({sql:"RELEASE"});}};
 const env={INFERENCE_FUNDING_ENABLED:"true",INFERENCE_FUNDING_RECIPIENT:recipient.address,INFERENCE_FUNDING_START_BLOCK:"99"};
 return {calls,options:{pool:{connect:async()=>client},provider:f.provider,vault:f.vault,input:{agentId:f.agentId,txHash:f.txHash,signature:f.signature},env}};
}
test("credit uses configured recipient and commits receipt and account together",async()=>{
 const f=await creditFixture();
 f.options.input.recipient=other.address;
 const r=await creditVerifiedFunding(f.options);
 assert.equal(r.creditedWei,"1000");assert.equal(r.availableWei,"1000");assert.equal(r.dailyLimitWei,"0");assert.equal(r.paymentAuthorized,false);
 const receipt=f.calls.find(x=>x.sql.startsWith("INSERT INTO nevo_engine.inference_funding"));
 assert.equal(receipt.args[4],recipient.address.toLowerCase());
 assert.equal(f.calls.at(-2).sql,"COMMIT");
});
test("duplicate deposit rolls back without adding credit",async()=>{
 const f=await creditFixture({duplicate:true});
 await assert.rejects(creditVerifiedFunding(f.options),/already credited/);
 assert.ok(!f.calls.some(x=>x.sql.startsWith("UPDATE nevo_engine.inference_accounts")));
 assert.equal(f.calls.at(-2).sql,"ROLLBACK");
});
test("funding disabled and preactivation deposits rejected before database access",async()=>{
 const f=await creditFixture();f.options.env.INFERENCE_FUNDING_ENABLED="false";
 await assert.rejects(creditVerifiedFunding(f.options),/disabled/);
 f.options.env.INFERENCE_FUNDING_ENABLED="true";f.options.env.INFERENCE_FUNDING_START_BLOCK="101";
 await assert.rejects(creditVerifiedFunding(f.options),/predates/);assert.equal(f.calls.length,0);
});
test("runtime owner mismatch and database failure both roll back",async()=>{
 const f=await creditFixture({profileOwner:other.address});
 await assert.rejects(creditVerifiedFunding(f.options),/Runtime owner mismatch/);
 assert.equal(f.calls.at(-2).sql,"ROLLBACK");assert.ok(!f.calls.some(x=>x.sql.startsWith("INSERT")));
 const g=await creditFixture({failUpdate:true});
 await assert.rejects(creditVerifiedFunding(g.options),/Database update failed/);
 assert.equal(g.calls.at(-2).sql,"ROLLBACK");
});

async function budgetFixture({stale=false,profileOwner=owner.address,limit="1000"}={}){
 const f=await fixture(),calls=[],now=1800000000;
 const input={agentId:"1",dailyLimitWei:limit,expiresAt:now+120};
 input.signature=await owner.signMessage(inferenceBudgetMessage(input));
 const client={async query(sql,args){calls.push({sql,args});
 if(sql.startsWith("SELECT owner"))return {rows:[{owner:profileOwner}]};
 if(sql.startsWith("UPDATE nevo_engine.inference_accounts"))return {rowCount:stale?0:1};
 return {rows:[],rowCount:1};
 },release(){calls.push({sql:"RELEASE"});}};
 return {calls,options:{pool:{connect:async()=>client},provider:f.provider,vault:f.vault,input,now}};
}
test("owner-signed budget sets daily limit including zero without moving funds",async()=>{
 for(const limit of ["1000","0"]){
 const f=await budgetFixture({limit});const r=await configureInferenceBudget(f.options);
 assert.equal(r.dailyLimitWei,limit);assert.equal(r.paymentAuthorized,false);assert.equal(r.automaticInferenceEnabled,false);
 const update=f.calls.find(x=>x.sql.startsWith("UPDATE nevo_engine.inference_accounts"));
 assert.deepEqual(update.args,["1",limit,f.options.input.expiresAt]);assert.ok(update.sql.includes("budget_signature_expiry"));
 assert.ok(!update.sql.includes("available_wei"));assert.equal(f.calls.at(-2).sql,"COMMIT");
 }
});
test("stale signed budget and profile mismatch roll back",async()=>{
 const f=await budgetFixture({stale:true});await assert.rejects(configureInferenceBudget(f.options),/Stale budget/);assert.equal(f.calls.at(-2).sql,"ROLLBACK");
 const g=await budgetFixture({profileOwner:other.address});await assert.rejects(configureInferenceBudget(g.options),/Runtime owner mismatch/);assert.equal(g.calls.at(-2).sql,"ROLLBACK");
});
test("reject modified budget, expired signature and wrong chain before database access",async()=>{
 const f=await budgetFixture();f.options.input.dailyLimitWei="1001";await assert.rejects(configureInferenceBudget(f.options),/Owner signature/);
 f.options.input.dailyLimitWei="1000";await assert.rejects(configureInferenceBudget({...f.options,now:f.options.input.expiresAt}),/Expired/);
 f.options.provider.getNetwork=async()=>({chainId:1n});await assert.rejects(configureInferenceBudget(f.options),/Wrong chain/);
 assert.equal(f.calls.length,0);
});
test("reject malformed or oversized budget values",()=>{
 for(const dailyLimitWei of ["-1","01","1.5",(2n**256n).toString()])assert.throws(()=>inferenceBudgetMessage({agentId:"1",dailyLimitWei,expiresAt:1800000120}),/Invalid daily limit/);
});

const publicEnv={INFERENCE_PUBLIC_FUNDING_ENABLED:"true",INFERENCE_FUNDING_ENABLED:"true",INFERENCE_PROVIDER_COST_READY:"true",INFERENCE_FUNDING_RECIPIENT:recipient.address,INFERENCE_FUNDING_START_BLOCK:"99"};
test("public funding fails closed when any readiness gate is absent",()=>{
 const disabled={enabled:false,chainId:99901,minConfirmations:12,recipient:null};
 assert.deepEqual(fundingAvailability({}),disabled);
 for(const key of ["INFERENCE_PUBLIC_FUNDING_ENABLED","INFERENCE_FUNDING_ENABLED","INFERENCE_PROVIDER_COST_READY"]){
 assert.deepEqual(fundingAvailability({...publicEnv,[key]:"false"}),disabled);
 }
 for(const patch of [{INFERENCE_FUNDING_RECIPIENT:"invalid"},{INFERENCE_FUNDING_RECIPIENT:"0x"+"0".repeat(40)},{INFERENCE_FUNDING_START_BLOCK:"0"},{INFERENCE_FUNDING_START_BLOCK:"9007199254740992"}]){
 assert.deepEqual(fundingAvailability({...publicEnv,...patch}),disabled);
 }
 assert.deepEqual(fundingAvailability(publicEnv),{enabled:true,chainId:99901,minConfirmations:12,recipient:recipient.address.toLowerCase()});
});
test("disabled claims and invalid signatures cannot reach RPC or database",async()=>{
 const forbidden=new Proxy({},{get(){throw Error("Unexpected external access");}});
 await assert.rejects(claimPublicFunding({pool:forbidden,provider:forbidden,vault:forbidden,input:{},env:{}}),/Public funding disabled/);
 await assert.rejects(claimPublicFunding({pool:forbidden,provider:forbidden,vault:forbidden,input:{signature:"bad"},env:publicEnv}),/Invalid signature/);
});
test("public signed claim delegates to verified atomic credit and rejects duplicate",async()=>{
 const f=await creditFixture();f.options.env={...publicEnv};
 f.options.input.recipient=other.address;
 assert.equal((await claimPublicFunding(f.options)).creditedWei,"1000");
 assert.equal(f.calls.at(-2).sql,"COMMIT");
 const g=await creditFixture({duplicate:true});g.options.env={...publicEnv};
 await assert.rejects(claimPublicFunding(g.options),/already credited/);
 assert.equal(g.calls.at(-2).sql,"ROLLBACK");
});

function depositFixture(){
 const env={...publicEnv,INFERENCE_DIRECT_DEPOSIT_ENABLED:"true"};
 const input={agentId:"1",sender:owner.address,amountWei:"1000"};
 const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:100}),getCode:async()=>"0x"};
 const vault={agents:async(id,opts)=>{assert.equal(id,"1");assert.equal(opts.blockTag,100);return {owner:owner.address};}};
 const pool={query:async(sql,args)=>{assert.match(sql,/^SELECT owner/);assert.deepEqual(args,["1"]);return {rows:[{owner:owner.address}]};}};
 return {env,input,provider,vault,pool};
}
test("deposit preflight returns owner-bound review without payment authorization",async()=>{
 const f=depositFixture();f.input.recipient=other.address;
 assert.deepEqual(await prepareFundingDeposit(f),{agentId:"1",sender:owner.address.toLowerCase(),recipient:recipient.address.toLowerCase(),amountWei:"1000",chainId:99901,minConfirmations:12,blockNumber:100,paymentAuthorized:false,broadcast:false});
});
test("direct deposit gate and invalid amount fail before external access",async()=>{
 const f=depositFixture();const forbidden=new Proxy({},{get(){throw Error("Unexpected external access");}});
 await assert.rejects(prepareFundingDeposit({...f,env:publicEnv,provider:forbidden,pool:forbidden}),/Direct deposit disabled/);
 for(const amountWei of ["0","-1","1.5","01",(2n**256n).toString()])await assert.rejects(prepareFundingDeposit({...f,input:{...f.input,amountWei},provider:forbidden,pool:forbidden}),/Invalid deposit amount/);
});
test("deposit preflight rejects wrong chain, inactive funding and contract recipient",async()=>{
 const f=depositFixture();f.provider.getNetwork=async()=>({chainId:1n});
 await assert.rejects(prepareFundingDeposit(f),/Wrong chain/);
 f.provider.getNetwork=async()=>({chainId:99901n});f.env.INFERENCE_FUNDING_START_BLOCK="101";
 await assert.rejects(prepareFundingDeposit(f),/Funding not active/);
 f.env.INFERENCE_FUNDING_START_BLOCK="99";f.provider.getCode=async()=>"0x6000";
 await assert.rejects(prepareFundingDeposit(f),/Invalid funding recipient/);
});
test("deposit preflight rejects wallet and runtime owner mismatch",async()=>{
 const f=depositFixture();f.input.sender=other.address;
 await assert.rejects(prepareFundingDeposit(f),/Agent owner mismatch/);
 f.input.sender=owner.address;f.pool.query=async()=>({rows:[{owner:other.address}]});
 await assert.rejects(prepareFundingDeposit(f),/Agent owner mismatch/);
 f.pool.query=async()=>({rows:[]});await assert.rejects(prepareFundingDeposit(f),/Agent owner mismatch/);
});
