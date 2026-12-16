import {recordVerifiedProtocolFee} from "./protocol-fee-ledger.mjs";
import {protocolReceiptFixture} from "./protocol-fee-receipt-fixture.mjs";
import {VERION_APPROVED_TREASURY} from "./protocol-fee-quote.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {inspectOperatorPaymentConflicts} from "./signer-provisioning.mjs";
import {runBackgroundDiscovery,readBackgroundDiscovery} from "./background-job-discovery.mjs";
test("real PostgreSQL concurrent initialization preserves legacy schema and separates chain records",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL;
 assert.ok(url,"CI database URL required");
 const p=new pg.Pool({connectionString:url,max:4});
 try{
 await p.query("CREATE SCHEMA IF NOT EXISTS nevo_engine; CREATE TABLE IF NOT EXISTS nevo_engine.legacy_sentinel(id integer PRIMARY KEY); INSERT INTO nevo_engine.legacy_sentinel VALUES (7) ON CONFLICT DO NOTHING");
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"};
 await Promise.all([initializeRobinhoodSchema(p,env),initializeRobinhoodSchema(p,env)]);
 await initializeRobinhoodSchema(p,env);
 const {rows:[r]}=await p.query("SELECT to_regclass('nevo_robinhood.native_job_evidence') IS NOT NULL AS evidence, to_regclass('nevo_robinhood.payment_intents') IS NOT NULL AS payments, (SELECT count(*)::int FROM nevo_engine.legacy_sentinel WHERE id=7) AS legacy, (SELECT count(*)::int FROM nevo_robinhood.jobs) AS jobs");
 assert.deepEqual(r,{evidence:true,payments:true,legacy:1,jobs:0});
 const {rows:constraints}=await p.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='nevo_robinhood.payment_intents'::regclass");
 assert.ok(constraints.some(x=>/chain_id\s*=\s*4663/.test(x.def)));
 const {rows:[assignment]}=await p.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='nevo_robinhood.assignment_trials'::regclass AND conname='assignment_trials_task_check'");
 for(const type of ["chain_snapshot","token_supply_report","contract_security_report"])assert.ok(assignment.def.includes(type));
 const id="00000000-0000-4000-8000-000000000001";
 await p.query("INSERT INTO nevo_robinhood.assignment_trials(id,agent_id,worker_id,owner,task,expires_at) VALUES($1,2,1,$2,$3,now()+interval '5 minutes')",[id,"0x"+"11".repeat(20),JSON.stringify({type:"token_supply_report"})]);
 await initializeRobinhoodSchema(p,env);
 assert.equal((await p.query("SELECT count(*)::int AS n FROM nevo_robinhood.assignment_trials WHERE id=$1",[id])).rows[0].n,1);
 await assert.rejects(p.query("UPDATE nevo_robinhood.assignment_trials SET task=$2 WHERE id=$1",[id,JSON.stringify({type:"unsupported"})]),/check constraint/);
 }finally{await p.end();}
});

test("real PostgreSQL stores only current owner discovery revisions and invalidates on preference changes",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2}),owner="0x"+"11".repeat(20),other="0x"+"22".repeat(20),agent="987654321",now=Date.now(),id="00000000-0000-4000-8000-000000000002";
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 await pool.query("INSERT INTO nevo_robinhood.runtime_profiles(agent_id,owner,config,signature_expiry) VALUES($1,$2,$3,123)",[agent,owner,JSON.stringify({enabled:true})]);
 await pool.query("INSERT INTO nevo_robinhood.agent_capability_preferences(agent_id,owner,capabilities,revision) VALUES($1,$2,$3,1)",[agent,owner,JSON.stringify(["chain_snapshot"])]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,expires_at) VALUES($1,2,1000,'chain_snapshot',now()+interval '5 minutes')",[id]);
 const args={pool,provider:{getNetwork:async()=>({chainId:4663n})},vault:{agents:async()=>({owner})},env:{BACKGROUND_JOB_DISCOVERY_ENABLED:"true"},cursor:"987654320",now};
 assert.equal((await runBackgroundDiscovery(args)).recorded,1);
 assert.equal((await readBackgroundDiscovery(pool,agent,owner)).candidateCount,1);
 assert.equal(await readBackgroundDiscovery(pool,agent,other),null);
 assert.equal((await runBackgroundDiscovery(args)).recorded,0);
 await pool.query("UPDATE nevo_robinhood.agent_capability_preferences SET revision=2,capabilities='[]' WHERE agent_id=$1",[agent]);
 assert.equal(await readBackgroundDiscovery(pool,agent,owner),null);
 assert.equal((await runBackgroundDiscovery({...args,now:now+1000})).recorded,0);
 }finally{await pool.query("DELETE FROM nevo_robinhood.owner_discovery_snapshots WHERE agent_id=$1",[agent]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.agent_capability_preferences WHERE agent_id=$1",[agent]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1",[agent]).catch(()=>{});await pool.query("DELETE FROM nevo_robinhood.open_listings WHERE id=$1",[id]).catch(()=>{});await pool.end();}
});

test("real PostgreSQL pins signer ring and version, rejects cross-ring changes and duplicate resources",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2});
 const a="987654322",b="987654323",owner="0x"+"11".repeat(20),vault="0x"+"22".repeat(20),op="0x"+"33".repeat(20),ring="projects/verion-test/locations/us-east1/keyRings/pilot",keyRef="verion-"+"a".repeat(43),resource=ring+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1";
 const insert="INSERT INTO nevo_robinhood.signer_provision_requests(agent_id,owner,vault,request_id,expires_at,signature,key_ring) VALUES($1,$2,$3,$4,123,'fixture',$5)";
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 await assert.rejects(pool.query(insert,[a,owner,vault,"0x"+"11".repeat(32),null]),/pinned ring/);
 await pool.query(insert,[a,owner,vault,"0x"+"11".repeat(32),ring]);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.signer_provision_requests SET key_ring=$2 WHERE agent_id=$1",[a,ring+"-other"]),/immutable/);
 const update="UPDATE nevo_robinhood.signer_provision_requests SET state='provisioned',operator_address=$2,key_ref=$3,key_version_resource=$4 WHERE agent_id=$1";
 await assert.rejects(pool.query(update,[a,op,keyRef,resource.replace("/1","/2")]),/check constraint/);
 await pool.query(update,[a,op,keyRef,resource]);
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 assert.equal((await pool.query("SELECT key_version_resource FROM nevo_robinhood.signer_provision_requests WHERE agent_id=$1",[a])).rows[0].key_version_resource,resource);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.signer_provision_requests SET operator_address=$2 WHERE agent_id=$1",[a,"0x"+"44".repeat(20)]),/immutable/);
 await pool.query(insert,[b,owner,vault,"0x"+"22".repeat(32),ring]);
 await assert.rejects(pool.query(update,[b,"0x"+"55".repeat(20),keyRef,resource]),/unique constraint/);
 }finally{await pool.query("DELETE FROM nevo_robinhood.signer_provision_requests WHERE agent_id IN ($1,$2)",[a,b]).catch(()=>{});await pool.end();}
});

test("real PostgreSQL detects unresolved operator reuse across different payers and settlement paths",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2});
 const server="00000000-0000-4000-8000-000000000071",local="00000000-0000-4000-8000-000000000072",op="0x"+"77".repeat(20),other="0x"+"88".repeat(20);
 const scan=(agentId,operator=op)=>inspectOperatorPaymentConflicts({pool,agentId,operator});
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,71,73,1000,$3),($2,72,73,1000,$3)",[server,local,JSON.stringify({type:"chain_snapshot"})]);
 assert.deepEqual(await scan("71"),{crossAgent:false,unresolved:false});
 await pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,status) VALUES($1,4663,$2,1,'prepared')",[server,op]);
 assert.deepEqual(await scan("71"),{crossAgent:false,unresolved:true});
 assert.deepEqual(await scan("72"),{crossAgent:true,unresolved:true});
 assert.deepEqual(await scan("72",other),{crossAgent:false,unresolved:false});
 await pool.query("INSERT INTO nevo_robinhood.native_settlement_reservations(job_id,payer_agent,reward_wei,result_digest,approval,signature,expires_at,usage_day) VALUES($1,72,1000,$2,'{}','fixture',now()-interval '1 minute',current_date)",[local,"a".repeat(64)]);
 await pool.query("INSERT INTO nevo_robinhood.local_settlement_attempts(job_id,operator_address,nonce,attempt_block,attempt_timestamp,max_gas_wei) VALUES($1,$2,2,1,1,1000)",[local,op]);
 assert.deepEqual(await scan("71"),{crossAgent:true,unresolved:true});
 await pool.query("UPDATE nevo_robinhood.payment_intents SET status='failed' WHERE job_id=$1",[server]);
 assert.deepEqual(await scan("72"),{crossAgent:false,unresolved:true});
 await pool.query("UPDATE nevo_robinhood.local_settlement_attempts SET state='failed',tx_hash=$2 WHERE job_id=$1",[local,"0x"+"77".repeat(32)]);
 assert.deepEqual(await scan("71"),{crossAgent:false,unresolved:false});
 }finally{
 await pool.query("DELETE FROM nevo_robinhood.local_settlement_attempts WHERE job_id=$1",[local]).catch(()=>{});
 await pool.query("DELETE FROM nevo_robinhood.native_settlement_reservations WHERE job_id=$1",[local]).catch(()=>{});
 await pool.query("DELETE FROM nevo_robinhood.payment_intents WHERE job_id=$1",[server]).catch(()=>{});
 await pool.query("DELETE FROM nevo_robinhood.jobs WHERE id IN ($1,$2)",[server,local]).catch(()=>{});
 await pool.end();
 }
});

 test("standard gas wallet identity is separate and immutable in PostgreSQL",async()=>{const url=process.env.ROBINHOOD_DATABASE_URL,p=new pg.Pool({connectionString:url,max:2}),agent="987654399",owner="0x"+"11".repeat(20),vault="0x"+"22".repeat(20),router="0x"+"33".repeat(20),wallet="0x"+"44".repeat(20),ring="projects/verion-test/locations/us-east1/keyRings/gas",ref="verion-"+"a".repeat(43),resource=ring+"/cryptoKeys/"+ref+"/cryptoKeyVersions/1";try{await initializeRobinhoodSchema(p,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url});await p.query("INSERT INTO nevo_robinhood.standard_gas_wallets(agent_id,owner,vault,router,router_code_hash,request_id,key_ring,expires_at,signature) VALUES($1,$2,$3,$4,$5,$6,$7,123,$8)",[agent,owner,vault,router,"0x"+"11".repeat(32),"0x"+"22".repeat(32),ring,"0x"+"aa".repeat(65)]);await assert.rejects(p.query("UPDATE nevo_robinhood.standard_gas_wallets SET owner=$2 WHERE agent_id=$1",[agent,wallet]),/immutable/);await p.query("UPDATE nevo_robinhood.standard_gas_wallets SET state='provisioned',gas_wallet=$2,key_ref=$3,key_version_resource=$4 WHERE agent_id=$1",[agent,wallet,ref,resource]);await assert.rejects(p.query("UPDATE nevo_robinhood.standard_gas_wallets SET gas_wallet=$2 WHERE agent_id=$1",[agent,owner]),/immutable/);await assert.rejects(p.query("DELETE FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1",[agent]),/immutable/);await initializeRobinhoodSchema(p,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url});assert.equal((await p.query("SELECT gas_wallet FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1",[agent])).rows[0].gas_wallet,wallet);}finally{await p.end();}});

import {applyStandardSchema} from "./standard-schema-migration.mjs";
test("standard schema migration verifies existing real PostgreSQL guards without touching legacy rows",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2});
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 const env={ROBINHOOD_DATABASE_URL:url,STANDARD_SCHEMA_MIGRATION_ENABLED:"true",STANDARD_SCHEMA_MIGRATION_ACK:"standard-agent-schema-v1",SETTLEMENT_PAUSED:"true"};
 const result=await applyStandardSchema({pool,provider:{getNetwork:async()=>({chainId:4663n})},env});
 assert.deepEqual(result,{status:"already_applied",tables:6,paymentAuthorized:false,broadcast:false});
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM nevo_engine.legacy_sentinel WHERE id=7")).rows[0].n,1);
 }finally{await pool.end();}
});

import {readFile} from "node:fs/promises";
import {Wallet,keccak256} from "ethers";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
import {standardPrivyReviewMessage,saveStandardPrivyReviewLocal} from "./standard-privy-binding.mjs";
test("real PostgreSQL Privy review separates provider identity, verifies owner signature and denies legacy voucher",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2}),owner=Wallet.createRandom(),gas=Wallet.createRandom(),a=n=>"0x"+String(n).repeat(40),code="0x6000",agentId="987654401";
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url});
 await pool.query(await readFile(new URL("./standard-privy-wallet-reviews.sql",import.meta.url),"utf8"));
 const binding={chainId:4663,agentId,owner:owner.address,vault:a(2),router:a(3),routerCodeHash:keccak256(code),gasWallet:gas.address,appId:"app-fixture",walletId:"wallet-fixture",policyId:"policy-fixture",policyDigest:"0x"+"ab".repeat(32),expiresAt:200};
 binding.externalId=standardPrivyExternalId(binding);
 const env={STANDARD_PRIVY_BINDING_REVIEW_ENABLED:"true",STANDARD_AGENT_LOCAL_TEST:"true",SETTLEMENT_PAUSED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",STANDARD_PRIVY_TEST_AGENT_ID:agentId,STANDARD_PRIVY_APP_ID:binding.appId,STANDARD_PRIVY_TEST_POLICY_ID:binding.policyId,EXTERNAL_AGENT_PILOT_OWNERS:owner.address};
 const provider={_getConnection:()=>({url:"http://127.0.0.1:18545"}),getNetwork:async()=>({chainId:4663n}),getBlock:async()=>({number:12,hash:"canonical"}),getCode:async x=>x===binding.router?code:"0x"};
 const args={pool,provider,vault:{getAddress:async()=>binding.vault,agents:async()=>({owner:owner.address,operator:binding.router})},routerContract:{getAddress:async()=>binding.router,vault:async()=>binding.vault},binding,sessionOwner:owner.address,signature:await owner.signMessage(standardPrivyReviewMessage(binding)),env,now:100};
 await assert.rejects(saveStandardPrivyReviewLocal({...args,env:{...env,STANDARD_AGENT_LOCAL_TEST:"false"}}));
 await assert.rejects(saveStandardPrivyReviewLocal({...args,signature:await gas.signMessage(standardPrivyReviewMessage(binding))}));
 assert.deepEqual(await saveStandardPrivyReviewLocal(args),{status:"review_saved_local",agentId,providerVerified:false,paymentAuthorized:false,broadcast:false});
 await assert.rejects(pool.query("UPDATE nevo_robinhood.standard_privy_wallet_reviews SET policy_id='changed' WHERE agent_id=$1",[agentId]),/immutable/);
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=$1",[agentId]),/immutable/);
 const ring="projects/verion-test/locations/us-east1/keyRings/gas";
 await assert.rejects(pool.query("INSERT INTO nevo_robinhood.standard_gas_wallets(agent_id,owner,vault,router,router_code_hash,request_id,key_ring,expires_at,signature) VALUES($1,$2,$3,$4,$5,$6,$7,123,$8)",[agentId,owner.address.toLowerCase(),binding.vault,binding.router,binding.routerCodeHash,"0x"+"55".repeat(32),ring,args.signature.toLowerCase()]),/Privy review conflicts/);
 const other={...binding,agentId:"987654402"};other.externalId=standardPrivyExternalId(other);
 await assert.rejects(saveStandardPrivyReviewLocal({...args,binding:other,env:{...env,STANDARD_PRIVY_TEST_AGENT_ID:other.agentId},signature:await owner.signMessage(standardPrivyReviewMessage(other))}));
 const {rows:[r]}=await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=$1",[agentId]);assert.equal(r.n,1);
 const jobId="00000000-0000-4000-8000-000000000401";
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task) VALUES($1,$2,1,1000,$3)",[jobId,agentId,JSON.stringify({type:"chain_snapshot"})]);
 await assert.rejects(pool.query("INSERT INTO nevo_robinhood.router_intents(job_id,payer_agent,worker_agent,reward_wei,owner,router_address,router_code_hash,vault_address,voucher_digest,typed,signature,observed_from_block) VALUES($1,$2,1,1000,$3,$4,$5,$6,$7,'{}',$8,12)",[jobId,agentId,owner.address.toLowerCase(),binding.router,binding.routerCodeHash,binding.vault,"0x"+"66".repeat(32),args.signature.toLowerCase()]),/Privy wallet review is not execution authorization/);
 }finally{await pool.end();}
});

import {readManualPrivyReview,saveManualPrivyReview,installManualPrivyReviewSchema} from "./standard-privy-manual-review.mjs";
test("manual wallet review pins provider snapshots and requires current owner signature",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:2}),owner=Wallet.createRandom(),gas=Wallet.createRandom(),a=n=>"0x"+String(n).repeat(40),code="0x6000",agentId="987654410",vaultAddress=a(2),router=a(3);
 const env={STANDARD_PRIVY_MANUAL_REVIEW_ENABLED:"true",SETTLEMENT_PAUSED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner.address,ROUTER_TEST_OWNER:owner.address,STANDARD_PRIVY_TEST_AGENT_ID:agentId,ROBINHOOD_VAULT_ADDRESS:vaultAddress,ROUTER_ADDRESS:router,ROUTER_CODE_HASH:keccak256(code),STANDARD_PRIVY_TEST_WALLET_ADDRESS:gas.address,STANDARD_PRIVY_APP_ID:"manual-app",STANDARD_PRIVY_TEST_WALLET_ID:"manual-wallet",STANDARD_PRIVY_TEST_POLICY_ID:"manual-policy",STANDARD_PRIVY_REVIEWED_POLICY_DIGEST:"0x"+"ab".repeat(32),STANDARD_PRIVY_REVIEWED_WALLET_DIGEST:"0x"+"cd".repeat(32),STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID:"runtime",STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID:"admin"};
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async()=>({number:12,hash:"canonical"}),getCode:async x=>x===router?code:"0x"};
 const args={pool,provider,vault:{getAddress:async()=>vaultAddress,agents:async()=>({owner:owner.address,operator:router})},routerContract:{getAddress:async()=>router,vault:async()=>vaultAddress},agentId,sessionOwner:owner.address,env,now:100};
 try{await initializeRobinhoodSchema(pool,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url});
 const migration={pool,provider,env:{STANDARD_PRIVY_REVIEW_SCHEMA_ENABLED:"true",STANDARD_PRIVY_REVIEW_SCHEMA_ACK:"privy-review-v1",SETTLEMENT_PAUSED:"true"}};
 await assert.rejects(installManualPrivyReviewSchema({...migration,env:{...migration.env,STANDARD_AGENT_EXECUTION_ENABLED:"true"}}),e=>e.reviewDiagnostic?.reason==="execution_gate");
 assert.deepEqual(await installManualPrivyReviewSchema(migration),{status:"review_schema_applied",paymentAuthorized:false,broadcast:false});
 const preview=await readManualPrivyReview(args);assert.equal(preview.status,"review_available");assert.match(preview.message,/Provider external ID: absent/);
 const input={expiresAt:preview.expiresAt,signature:await owner.signMessage(preview.message)};
 await assert.rejects(saveManualPrivyReview({...args,input,clock:()=>500}));
 await assert.rejects(saveManualPrivyReview({...args,input,env:{...env,STANDARD_PRIVY_REVIEWED_WALLET_DIGEST:"0x"+"ef".repeat(32)},clock:()=>100}));
 await assert.rejects(saveManualPrivyReview({...args,input:{...input,signature:await gas.signMessage(preview.message)},clock:()=>100}));
 assert.equal((await saveManualPrivyReview({...args,input,clock:()=>100})).status,"review_saved");
 assert.equal((await readManualPrivyReview(args)).paymentAuthorized,false);
 await assert.rejects(saveManualPrivyReview({...args,input,clock:()=>100}));
 }finally{await pool.end();}
});


test("protocol revenue records a canonical paid-route receipt once, only after matching confirmed settlement",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:4});
 const f=await protocolReceiptFixture(),a=f.args,j=a.job;
 const review={jobId:j.id,txHash:a.txHash,epoch:a.epoch,deadline:a.deadline,signature:a.signature,feePayerAddress:a.feePayerAddress,verifierAddress:a.verifierAddress};
 const env={ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true",SETTLEMENT_PAUSED:"true",VERION_PROTOCOL_REVENUE_ACCOUNTING_ENABLED:"true",VERION_PROTOCOL_REVENUE_ACCOUNTING_ACK:"confirmed-fee-receipt-only-v1",VERION_PROTOCOL_REVENUE_JOB_ID:j.id,VERION_PROTOCOL_REVENUE_TX_HASH:a.txHash,VERION_PROTOCOL_TREASURY_ADDRESS:VERION_APPROVED_TREASURY,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:a.routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:a.routeCodeHash,ROUTER_ADDRESS:a.routerAddress,ROUTER_CODE_HASH:a.routerCodeHash,ROBINHOOD_VAULT_ADDRESS:a.vaultAddress};
 const input={pool,provider:a.provider,review,env};
 const counts=async()=> (await pool.query("SELECT (SELECT count(*)::int FROM nevo_robinhood.protocol_fee_receipt_links WHERE job_id=$1) AS links,(SELECT count(*)::int FROM nevo_robinhood.revenue_receipts WHERE tx_hash=$2) AS receipts",[j.id,a.txHash])).rows[0];
 try{
 await initializeRobinhoodSchema(pool,env);
 await pool.query(await readFile(new URL("./protocol-fee-ledger.sql",import.meta.url),"utf8"));
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,status) VALUES($1,$2,$3,$4,$5,$6,'completed')",[j.id,j.payer_agent,j.worker_agent,j.reward_wei,{type:"chain_snapshot"},{digest:j.result_digest,paymentAuthorized:false}]);
 assert.equal((await recordVerifiedProtocolFee({...input,env:{...env,VERION_PROTOCOL_REVENUE_ACCOUNTING_ENABLED:"false"}})).status,"disabled");
 assert.equal((await recordVerifiedProtocolFee(input)).status,"protocol_revenue_accounting_blocked");
 assert.deepEqual(await counts(),{links:0,receipts:0});
 // CI-only synthetic confirmed payment row: no live signing, submission or funds.
 await pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,tx_hash,signed_transaction,status) VALUES($1,4663,$2,897654,$3,'fixture-only','confirmed')",[j.id,a.feePayerAddress.toLowerCase(),a.txHash]);
 f.state.head=20;
 assert.equal((await recordVerifiedProtocolFee(input)).status,"receipt_unconfirmed");
 f.state.head=30;f.state.receipt={...f.receipt,logs:[f.paymentLog,f.jobLog]};
 assert.equal((await recordVerifiedProtocolFee(input)).status,"protocol_revenue_accounting_blocked");
 assert.deepEqual(await counts(),{links:0,receipts:0});
 f.state.receipt=f.receipt;
 const results=await Promise.all([recordVerifiedProtocolFee(input),recordVerifiedProtocolFee(input)]);
 assert.deepEqual(results.map(x=>x.status).sort(),["protocol_revenue_already_recorded","protocol_revenue_recorded"]);
 assert.ok(results.every(x=>x.amountWei==="20000000000"&&!x.broadcast&&!x.paymentAuthorized));
 assert.deepEqual(await counts(),{links:1,receipts:1});
 const {rows:[row]}=await pool.query("SELECT fee_wei::text,reward_wei::text FROM nevo_robinhood.protocol_fee_receipt_links WHERE job_id=$1",[j.id]);
 assert.deepEqual(row,{fee_wei:"20000000000",reward_wei:j.reward_wei});
 await assert.rejects(pool.query("UPDATE nevo_robinhood.protocol_fee_receipt_links SET fee_wei=1 WHERE job_id=$1",[j.id]),/immutable/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.revenue_receipts SET amount_wei=1 WHERE tx_hash=$1",[a.txHash]),/immutable/);
 await initializeRobinhoodSchema(pool,env);
 assert.deepEqual(await counts(),{links:1,receipts:1});
 assert.equal((await recordVerifiedProtocolFee(input)).status,"protocol_revenue_already_recorded");
 console.log("PASS exact protocol revenue: canonical receipt, confirmed job, atomic record, no duplicate, restart preserved");
 }finally{await pool.end();}
});


test("paid route journal binds exact job, fee, nonce and blocks all legacy settlement paths",async()=>{
 const url=process.env.ROBINHOOD_DATABASE_URL,pool=new pg.Pool({connectionString:url,max:4});
 const jobId="81000000-0000-4000-8000-000000000073",otherId="81000000-0000-4000-8000-000000000074",wallet="0x"+"45".repeat(20),digest="cd".repeat(32),reward="10000000000000",fee="20000000000",gas="10000000000000",max="20020000000000";
 const h=n=>"0x"+n.repeat(32),consent={payer:"41",worker:"42",jobId,gasWallet:wallet,rewardWei:reward,maxGasWei:gas,expiresAt:1300},terms={feeWei:fee,maxTotalWei:max,feeBps:20,treasuryAddress:VERION_APPROVED_TREASURY,routeAddress:"0x"+"46".repeat(20),routeCodeHash:h("ab")};
 const reserve="INSERT INTO nevo_robinhood.protocol_fee_reservations(job_id,proof_digest,voucher_digest,evidence_digest,consent,fee_terms,owner_signature,epoch,gas_wallet,policy_digest,wallet_digest,reward_wei,fee_wei,max_gas_wei,max_total_wei,reserved_at,deadline) VALUES($1,$2,$3,$4,$5,$6,$7,3,$8,$9,$10,$11,$12,$13,$14,1000,1200)";
 const args=[jobId,h("11"),h("22"),"0x"+digest,consent,terms,"0x"+"66".repeat(65),wallet,h("33"),h("44"),reward,fee,gas,max];
 const attempt="INSERT INTO nevo_robinhood.protocol_fee_attempts(job_id,gas_wallet,nonce,envelope_digest,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,$3,$4,$5,$6,$7)";
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 await pool.query(await readFile(new URL("./protocol-fee-execution-journal.sql",import.meta.url),"utf8"));
 for(const id of [jobId,otherId]){
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result) VALUES($1,41,42,$2,$3,$4)",[id,reward,{type:"chain_snapshot"},{digest,paymentAuthorized:false}]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence) VALUES($1,'chain_snapshot',$2,$3)",[id,digest,{state:"evidence_verified",resultDigest:digest,paymentAuthorized:false}]);
 }
 await assert.rejects(pool.query(reserve,args.map((v,i)=>i===5?{...terms,treasuryAddress:wallet}:v)),/scope mismatch/);
 const results=await Promise.allSettled([pool.query(reserve,args),pool.query(reserve,args)]);
 assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.protocol_fee_reservations SET deadline=1199 WHERE job_id=$1",[jobId]),/immutable/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1",[jobId]),/immutable/);
 await assert.rejects(pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce) VALUES($1,4663,$2,8877)",[jobId,wallet]),/reserved for protocol fee/);
 await assert.rejects(pool.query(attempt,[jobId,wallet,7,h("55"),gas,"20000000001",1050]),/scope mismatch/);
 await assert.rejects(pool.query(attempt,[jobId,wallet,7,h("55"),"10000000000001",fee,1050]),/scope mismatch/);
 await assert.rejects(pool.query(attempt,[jobId,wallet,7,h("55"),gas,fee,1200]),/scope mismatch/);
 await pool.query(attempt,[jobId,wallet,7,h("55"),gas,fee,1050]);
 await assert.rejects(pool.query(attempt,[jobId,wallet,8,h("56"),gas,fee,1051]),/duplicate key/);
 await pool.query("INSERT INTO nevo_robinhood.protocol_fee_hashes(job_id,tx_hash) VALUES($1,$2)",[jobId,h("77")]);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.protocol_fee_hashes SET tx_hash=$2 WHERE job_id=$1",[jobId,h("78")]),/immutable/);
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1",[jobId]),/immutable/);
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 await assert.rejects(pool.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce) VALUES($1,4663,$2,8877)",[jobId,wallet]),/reserved for protocol fee/);
 const {rows:[state]}=await pool.query("SELECT (SELECT count(*)::int FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=$1) AS reservations,(SELECT count(*)::int FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=$1) AS attempts,(SELECT count(*)::int FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=$1) AS hashes,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1) AS payments",[jobId]);
 assert.deepEqual(state,{reservations:1,attempts:1,hashes:1,payments:0});
 console.log("PASS isolated paid-route journal: one reservation, one attempt, one hash, no legacy overlap or retry, restart preserved");
 }finally{await pool.end();}
});
