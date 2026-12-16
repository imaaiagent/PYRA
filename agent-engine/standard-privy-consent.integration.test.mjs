import {reworkUnpayableChainSnapshot} from "./chain-snapshot-rework.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {Wallet,Interface,Transaction,keccak256,id,ZeroAddress} from "ethers";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {manualPrivyReviewMessage} from "./standard-privy-manual-review.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
import {privySnapshotDigest} from "./standard-privy-readonly.mjs";
import {prepareLockedPrivyProductionConsent,saveLockedPrivyProductionConsent,preflightPrivyProductionConsent} from "./standard-settlement-identity.mjs";
import {ROUTER_ABI,routerTypedData} from "./router-settlement.mjs";
import {rehearsePrivyAccounting} from "./standard-privy-accounting-fixture.mjs";

test("full paused consent challenge, owner signature and durable journal using PostgreSQL and isolated RPC/provider fixtures",async t=>{
 const url=process.env.ROBINHOOD_PRIVY_TEST_DATABASE_URL;
 const db=new URL(url);
 assert.equal(db.hostname,"127.0.0.1");assert.equal(db.pathname,"/verion_privy_ci");
 const pool=new pg.Pool({connectionString:url,max:4});
 const owner=Wallet.createRandom(),verifier=Wallet.createRandom(),a=n=>"0x"+String(n).repeat(40),code="0x6000",agentId="8001",worker="8002",jobId="81000000-0000-4000-8000-000000000001",listing="81000000-0000-4000-8000-000000000002";
 const gasSigner=Wallet.createRandom();
 const b={agentId,owner:owner.address.toLowerCase(),vault:a(1),router:a(2),gasWallet:gasSigner.address.toLowerCase(),routerCodeHash:keccak256(code),appId:"fixture_app",walletId:"fixture_wallet",policyId:"fixture_policy",signerId:"fixture_runtime",policyOwnerId:"fixture_admin"};
 const condition=(field,value)=>({field_source:"ethereum_transaction",field,operator:"eq",value});
 const policy={id:b.policyId,version:"1.0",chain_type:"ethereum",owner_id:b.policyOwnerId,rules:[{method:"eth_signTransaction",action:"ALLOW",conditions:[condition("to",b.router),condition("chain_id","4663"),condition("value","0"),{field_source:"ethereum_calldata",field:"function_name",operator:"eq",value:"settle",abi:[{type:"function",name:"settle",inputs:[{name:"v",type:"tuple",components:[{name:"jobId",type:"bytes32"},{name:"payer",type:"uint256"},{name:"worker",type:"uint256"},{name:"reward",type:"uint256"},{name:"evidenceDigest",type:"bytes32"},{name:"epoch",type:"uint256"},{name:"deadline",type:"uint256"}]},{name:"signature",type:"bytes"}],outputs:[],stateMutability:"nonpayable"}]}]}]};
 const wallet={id:b.walletId,chain_type:"ethereum",address:b.gasWallet,owner_id:b.policyOwnerId,policy_ids:[b.policyId],additional_signers:[{signer_id:b.signerId,override_policy_ids:[b.policyId]}],external_id:null,exported_at:null,archived_at:null,imported_at:null};
 b.policyDigest=privySnapshotDigest(policy);b.walletDigest=privySnapshotDigest(wallet);b.internalReference=standardPrivyExternalId(b);
 const head={number:100,timestamp:1000,hash:id("head")},snapshot={number:80,timestamp:900,hash:id("snapshot")},task={type:"chain_snapshot"},resultData={type:"chain_snapshot",chainId:4663,blockNumber:80,blockHash:snapshot.hash,timestamp:900},digest=createHash("sha256").update(JSON.stringify(resultData)).digest("hex"),result={result:resultData,digest,paymentAuthorized:false};
 const env={STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED:"true",STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ACK:"consent-evidence-only-v1",STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED:"true",SETTLEMENT_PAUSED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_TEST_AGENT_ID:agentId,ROUTER_TEST_PAYER_AGENT_ID:agentId,STANDARD_PRIVY_TEST_JOB_ID:jobId,ROUTER_TEST_OWNER:b.owner,EXTERNAL_AGENT_PILOT_OWNERS:b.owner,STANDARD_PRIVY_CONSENT_MAX_GAS_WEI:"500",STANDARD_PRIVY_APP_ID:b.appId,STANDARD_PRIVY_TEST_WALLET_ID:b.walletId,STANDARD_PRIVY_TEST_POLICY_ID:b.policyId,STANDARD_PRIVY_REVIEWED_POLICY_DIGEST:b.policyDigest,STANDARD_PRIVY_REVIEWED_WALLET_DIGEST:b.walletDigest,STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID:b.signerId,STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID:b.policyOwnerId,ROUTER_CODE_HASH:b.routerCodeHash,ROUTER_ADDRESS:b.router,ROBINHOOD_VAULT_ADDRESS:b.vault,STANDARD_PRIVY_TEST_WALLET_ADDRESS:b.gasWallet,STANDARD_PRIVY_READONLY_APP_SECRET:"fixture-only"};
 const abi=new Interface([...ROUTER_ABI,"function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function gasBalances(uint256) view returns(uint256)","function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"]);
 let epoch=3n,drift=false;
 let retainedEscrow=0n;
 const provider={getNetwork:async()=>({chainId:4663n}),getBlock:async n=>n===80?snapshot:head,getCode:async address=>address.toLowerCase()===b.gasWallet?"0x":code,getBalance:async()=>1000n,getTransactionCount:async()=>0,call:async tx=>{
  const parsed=abi.parseTransaction({data:tx.data});
  const values={vault:[b.vault],policy:[[b.owner,[verifier.address,2000n,3000n,4000n,2000n],epoch,0n,0n,0n]],settled:[false],agents:[b.owner,b.router,10000n,3000n,2000n,0n,0n],gasPolicies:[ZeroAddress,0n,0n,0n],gasBalances:[retainedEscrow],recipientAllowed:[true]};
  if(!values[parsed.name])throw Error("Unexpected fixture call "+parsed.name);
  return abi.encodeFunctionResult(parsed.name,values[parsed.name]);
 }};
 t.mock.method(globalThis,"fetch",async (url,opts)=>{assert.equal(opts.method,"GET");const data=url.endsWith("/"+b.policyId)?policy:url.endsWith("/"+b.walletId)?wallet:null;assert.ok(data);return {ok:true,text:async()=>JSON.stringify(drift?{...data,changed:true}:data)};});
 try{
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 for(const file of ["standard-gas-wallets.sql","standard-privy-wallet-reviews.sql","privy-production-consents.sql"])await pool.query(await readFile(new URL("./"+file,import.meta.url),"utf8"));
 const sig=await owner.signMessage(manualPrivyReviewMessage(b,100));
 await pool.query("INSERT INTO nevo_robinhood.standard_privy_wallet_reviews(agent_id,owner,vault,router,router_code_hash,gas_wallet,app_id,wallet_id,policy_id,policy_digest,external_id,signature,expires_at,review_mode,wallet_digest,runtime_signer_id,policy_owner_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,100,'manual_pilot',$13,$14,$15)",[agentId,b.owner,b.vault,b.router,b.routerCodeHash,b.gasWallet,b.appId,b.walletId,b.policyId,b.policyDigest,b.internalReference,sig,b.walletDigest,b.signerId,b.policyOwnerId]);
 await pool.query("INSERT INTO nevo_robinhood.runtime_profiles(agent_id,owner,config,signature_expiry) VALUES($1,$2,$3,2000)",[agentId,b.owner,{enabled:true}]);
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,$2,$3,1000,$4,$5,$6)",[jobId,agentId,worker,task,result,new Date(800000)]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) VALUES($1,'chain_snapshot',$2,$3,$4)",[jobId,digest,{state:"evidence_verified",taskType:"chain_snapshot",resultDigest:digest,paymentAuthorized:false},new Date(950000)]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,$2,1000,'chain_snapshot','matched',now()+interval '1 hour',$3)",[listing,agentId,jobId]);
 await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,$2,1000)",[listing,worker]);
 const args={pool,provider,env,sessionOwner:b.owner,agentId};
 retainedEscrow=5000000000000n;
 await assert.rejects(prepareLockedPrivyProductionConsent(args));
 await assert.rejects(prepareLockedPrivyProductionConsent({...args,env:{...env,STANDARD_PRIVY_CONSENT_RETAINED_ESCROW_WEI:"5000000000001"}}));
 const retained=await prepareLockedPrivyProductionConsent({...args,env:{...env,STANDARD_PRIVY_CONSENT_RETAINED_ESCROW_WEI:String(retainedEscrow)}});
 assert.equal(retained.legacyEscrowRetainedWei,String(retainedEscrow));assert.ok(retained.blockers.includes("retained_escrow_execution_review_required"));assert.equal(retained.paymentAuthorized,false);assert.equal(retained.executionReady,false);
 retainedEscrow=0n;
 const preflightEnv={...env,STANDARD_PRIVY_CONSENT_PREFLIGHT_ENABLED:"true",STANDARD_PRIVY_CONSENT_UI_ENABLED:"false",STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED:"false",STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED:"false",STANDARD_PRIVY_PREFLIGHT_GAS_CAP_WEI:"500"};
 const preflight=await preflightPrivyProductionConsent({pool,provider,env:preflightEnv});
 assert.equal(preflight.status,"consent_preflight_passed");assert.equal(preflight.jobId,jobId);assert.equal(preflight.proposedGasCapWei,"500");
 for(const key of ["message","signature","consent","deadline"])assert.equal(preflight[key],undefined);
 for(const key of ["paymentAuthorized","broadcast","executionReady","mainnetFeeBoundVerified"])assert.equal(preflight[key],false);
 const {rows:[beforeConsent]}=await pool.query("SELECT count(*)::int AS count FROM nevo_robinhood.privy_production_consents");assert.equal(beforeConsent.count,0);
 assert.equal((await preflightPrivyProductionConsent({pool,provider,env:{...preflightEnv,STANDARD_PRIVY_CONSENT_UI_ENABLED:"true"}})).status,"disabled");
 assert.equal((await preflightPrivyProductionConsent({pool,provider,env:{...preflightEnv,PAYMENT_EXECUTION_ENABLED:"true"}})).status,"consent_preflight_unavailable");
 await assert.rejects(prepareLockedPrivyProductionConsent({...args,env:preflightEnv}));
 const draft=await prepareLockedPrivyProductionConsent(args);
 assert.equal(draft.status,"consent_available");assert.equal(draft.consent.rewardWei,"1000");assert.equal(draft.consent.worker,worker);assert.equal(draft.evidenceDigest,"0x"+digest);assert.equal(draft.consent.maxGasWei,"500");assert.equal(draft.paymentAuthorized,false);
 const signature=await owner.signMessage(draft.message);
 const input={...args,consent:draft.consent,epoch:draft.epoch,evidenceDigest:draft.evidenceDigest,deadline:draft.deadline,signature};
 await assert.rejects(saveLockedPrivyProductionConsent({...input,consent:{...input.consent,maxGasWei:"501"}}));
 epoch=4n;await assert.rejects(saveLockedPrivyProductionConsent(input));epoch=3n;
 drift=true;await assert.rejects(saveLockedPrivyProductionConsent(input));drift=false;
 const outcomes=await Promise.allSettled([saveLockedPrivyProductionConsent(input),saveLockedPrivyProductionConsent(input)]);
 assert.equal(outcomes.filter(x=>x.status==="fulfilled").length,1);
 const saved=outcomes.find(x=>x.status==="fulfilled").value;
 assert.equal(saved.status,"production_consent_recorded");assert.equal(saved.paymentAuthorized,false);assert.equal(saved.broadcast,false);assert.equal(saved.executionReady,false);
 const {rows:[row]}=await pool.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1",[jobId]);assert.equal(row.proof_digest,id(draft.message));
 await assert.rejects(prepareLockedPrivyProductionConsent(args),/already recorded/);
 const migrationEnv={...env,STANDARD_PRIVY_EXECUTION_SCHEMA_ENABLED:"true",STANDARD_PRIVY_EXECUTION_SCHEMA_ACK:"privy-execution-journal-v1",STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED:"false",STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED:"false",ROBINHOOD_DATABASE_URL:url};
 const migrationArgs={pool,provider,env:migrationEnv};
 await assert.rejects(installPrivyExecutionSchema({...migrationArgs,env:{...migrationEnv,STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED:"true"}}));
 await assert.rejects(installPrivyExecutionSchema({...migrationArgs,env:{...migrationEnv,STANDARD_PRIVY_EXECUTION_SCHEMA_ACK:"wrong"}}));
 const migrated=await installPrivyExecutionSchema(migrationArgs);
 assert.equal(migrated.status,"execution_schema_applied");assert.equal(migrated.ledgerPreserved,true);assert.deepEqual(migrated.counts,{attempts:0,hashes:0,receipts:0});assert.equal(migrated.executionReady,false);
 assert.equal((await installPrivyExecutionSchema(migrationArgs)).status,"already_applied");

 const attemptSql="INSERT INTO nevo_robinhood.privy_execution_attempts(job_id,proof_digest,gas_wallet,nonce,envelope_digest,maximum_fee_wei,prepared_at) VALUES($1,$2,$3,$4,$5,$6,$7)";
 const typed=routerTypedData({routerAddress:b.router,job:{id:jobId,payer_agent:agentId,worker_agent:worker,reward_wei:"1000",result_digest:digest},epoch:draft.epoch,deadline:draft.deadline});
 const v2Args={...migrationArgs,env:{...migrationEnv,STANDARD_PRIVY_EXECUTION_SCHEMA_ACK:"privy-execution-journal-v2"}};
 await assert.rejects(installPrivyExecutionSchema({...v2Args,env:{...v2Args.env,STANDARD_PRIVY_CONSENT_RENEWAL_ENABLED:"true"}}));
 const upgraded=await installPrivyExecutionSchema(v2Args);
 const handoffSchemaArgs={...v2Args,env:{...v2Args.env,STANDARD_PRIVY_HANDOFF_SCHEMA_ENABLED:"true",STANDARD_PRIVY_HANDOFF_SCHEMA_ACK:"encrypted-voucher-schema-v1"}};
 assert.equal((await installPrivyExecutionSchema(handoffSchemaArgs)).handoffSchemaInstalled,true);
 assert.equal((await installPrivyExecutionSchema(handoffSchemaArgs)).ledgerPreserved,true);
 assert.equal(upgraded.status,"execution_schema_v2_applied");assert.equal(upgraded.consentsPreserved,true);assert.equal(upgraded.ledgerPreserved,true);assert.deepEqual(upgraded.counts,{attempts:0,hashes:0,receipts:0});
 assert.equal((await installPrivyExecutionSchema(v2Args)).status,"execution_schema_v2_already_applied");
 const {rows:[preservedProof]}=await pool.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1",[jobId]);assert.deepEqual(preservedProof,row);
 const recoveryEnv={...env,STANDARD_PRIVY_JOURNAL_RECOVERY_ENABLED:"true",STANDARD_PRIVY_RECEIPT_REVIEW_ENABLED:"true"};
 const recoveryArgs={pool,provider,env:recoveryEnv};
 assert.equal((await reviewJournaledPrivyReceipt(recoveryArgs)).status,"no_attempt");
 await pool.query("INSERT INTO nevo_robinhood.privy_voucher_reservations(job_id,proof_digest,voucher_digest,reserved_at,deadline,maximum_fee_wei) VALUES($1,$2,$3,$4,$5,$6)",[jobId,row.proof_digest,typed.digest,1000,draft.deadline,"500"]);
 const reservedUnresolved=await reviewJournaledPrivyReceipt(recoveryArgs);
 assert.equal(reservedUnresolved.status,"voucher_reserved_unresolved");assert.equal(reservedUnresolved.retryAllowed,false);
 const verifierSignature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 const tx={type:2,chainId:4663n,to:b.router,value:0n,nonce:0,gasLimit:500n,maxFeePerGas:1n,maxPriorityFeePerGas:0n,data:abi.encodeFunctionData("settle",[typed.message,verifierSignature]),accessList:[]};
 const unsigned=Transaction.from(tx).unsignedSerialized;
 const attempt=[jobId,row.proof_digest,b.gasWallet,0,keccak256(unsigned),500,1001];
 await assert.rejects(pool.query(attemptSql,[...attempt.slice(0,5),501,1001]),/consent mismatch/);
 await assert.rejects(pool.query(attemptSql,[...attempt.slice(0,6),draft.consent.expiresAt]),/consent mismatch/);
 const attempts=await Promise.allSettled([pool.query(attemptSql,attempt),pool.query(attemptSql,attempt)]);
 assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.privy_execution_attempts SET nonce=1 WHERE job_id=$1",[jobId]),/immutable/);
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1",[jobId]),/immutable/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.jobs SET status='approved' WHERE id=$1",[jobId]),/immutable/);
 const unresolved=await reviewJournaledPrivyReceipt(recoveryArgs);assert.equal(unresolved.status,"hash_unresolved");assert.equal(unresolved.retryAllowed,false);assert.equal(unresolved.accountingUpdated,false);
 assert.equal((await reviewJournaledPrivyReceipt({...recoveryArgs,env:{...recoveryEnv,STANDARD_AGENT_EXECUTION_ENABLED:"true"}})).status,"disabled");
 const txHash=id("synthetic receipt hash");
 await pool.query("INSERT INTO nevo_robinhood.privy_execution_hashes(job_id,tx_hash) VALUES($1,$2)",[jobId,txHash]);
 const absent=await reviewJournaledPrivyReceipt({...recoveryArgs,provider:{...provider,getTransaction:async()=>null}});assert.equal(absent.status,"receipt_unresolved");assert.equal(absent.txHash,txHash);assert.equal(absent.retryAllowed,false);
 const mismatched=await reviewJournaledPrivyReceipt({...recoveryArgs,provider:{...provider,getTransaction:async()=>({hash:txHash,from:b.owner,chainId:4663n,type:2,nonce:0,value:0n,to:b.router,accessList:[]})}});assert.equal(mismatched.status,"journal_recovery_blocked");assert.equal(mismatched.accountingUpdated,false);

 await assert.rejects(pool.query("UPDATE nevo_robinhood.privy_execution_hashes SET tx_hash=$2 WHERE job_id=$1",[jobId,id("replacement")]),/immutable/);
 const receiptSql="INSERT INTO nevo_robinhood.privy_execution_receipts(job_id,tx_hash,status,block_number,block_hash,actual_fee_wei) VALUES($1,$2,$3,$4,$5,$6)";
 const blockHash=id("receipt block"),headHash=id("later head");
 const receipt=[jobId,txHash,"settlement_receipt_observed",110,blockHash,400];
 await assert.rejects(pool.query(receiptSql,[...receipt.slice(0,5),501]),/receipt mismatch/);
 const pabi=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
 const event=(a,i,name,args)=>({address:a,...i.encodeEventLog(i.getEvent(name),args)});
 const m=typed.message,logs=[event(b.router,abi,"JobSettled",[m.jobId,BigInt(m.payer),BigInt(m.worker),BigInt(m.reward),m.evidenceDigest,BigInt(m.epoch),typed.digest]),event(b.vault,pabi,"NevoPayment",[BigInt(m.payer),BigInt(m.worker),BigInt(m.reward)])];
 const chain={...provider,getBlock:async n=>n===100?head:n===110?{number:110,timestamp:1100,hash:blockHash}:{number:130,timestamp:1130,hash:headHash},
 getTransaction:async()=>({...tx,hash:txHash,from:b.gasWallet,blockHash,blockNumber:110}),
 getTransactionReceipt:async()=>({hash:txHash,blockHash,blockNumber:110,from:b.gasWallet,to:b.router,status:1,logs,confirmations:async()=>21}),
 send:async method=>method==="eth_getTransactionByHash"?{hash:txHash,blockHash,blockNumber:"0x6e",type:"0x2",chainId:"0x1237",gas:"0x1f4",maxFeePerGas:"0x1",maxPriorityFeePerGas:"0x0"}:{transactionHash:txHash,blockHash,blockNumber:"0x6e",type:"0x2",gasUsed:"0x190",effectiveGasPrice:"0x1",gasUsedForL1:"0x10",status:"0x1"}};
 // Corrupt a READ fixture only; actual immutable database rows stay unchanged.
 const corruptPool={connect:async()=>{const client=await pool.connect();return {release:()=>client.release(),query:async(sql,params)=>{const result=await client.query(sql,params);if(sql.startsWith("SELECT * FROM nevo_robinhood.privy_voucher_reservations"))return {...result,rows:result.rows.map(r=>({...r,voucher_digest:id("mismatched reservation")}))};return result;}};}};
 const wrongVoucher=await reviewJournaledPrivyReceipt({...recoveryArgs,pool:corruptPool,provider:chain});assert.equal(wrongVoucher.status,"journal_recovery_blocked");assert.equal(wrongVoucher.retryAllowed,false);assert.equal(wrongVoucher.accountingUpdated,false);
 const observed=await reviewJournaledPrivyReceipt({...recoveryArgs,provider:chain});assert.equal(observed.status,"settlement_receipt_observed");
 const accountingArgs={...recoveryArgs,provider:chain,env:{...recoveryEnv,STANDARD_PRIVY_ACCOUNTING_FIXTURE_ENABLED:"true",ROBINHOOD_PRIVY_TEST_DATABASE_URL:url}};
 const blocked=await rehearsePrivyAccounting({...accountingArgs,env:{...accountingArgs.env,ROBINHOOD_PRIVY_TEST_DATABASE_URL:"postgresql://verion:fixture@127.0.0.1:5432/production"}});assert.equal(blocked.status,"disabled");
 const wrongPool=await rehearsePrivyAccounting({...accountingArgs,pool:{options:{connectionString:"postgresql://verion:fixture@127.0.0.1:5432/production"},connect:async()=>{throw Error("Unexpected connection");}}});assert.equal(wrongPool.status,"disabled");
 const {rows:[stillPending]}=await pool.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[jobId]);assert.equal(stillPending.status,"pending");
 const productionAccountingArgs={pool,provider:chain,env:{...recoveryEnv,ROBINHOOD_DATABASE_URL:url,STANDARD_PRIVY_ACCOUNTING_ENABLED:"true",STANDARD_PRIVY_ACCOUNTING_ACK:"canonical-receipt-only-v1",STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:row.proof_digest}};
 const disabledAccounting=await reconcilePrivyAccounting({...productionAccountingArgs,env:{...productionAccountingArgs.env,STANDARD_PRIVY_ACCOUNTING_ACK:""}});assert.equal(disabledAccounting.status,"disabled");
 const wrongProofAccounting=await reconcilePrivyAccounting({...productionAccountingArgs,env:{...productionAccountingArgs.env,STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:id("wrong proof")}});assert.equal(wrongProofAccounting.status,"accounting_blocked");
 const wrongDBAccounting=await reconcilePrivyAccounting({...productionAccountingArgs,env:{...productionAccountingArgs.env,ROBINHOOD_DATABASE_URL:"postgresql://invalid@127.0.0.1:5432/production"}});assert.equal(wrongDBAccounting.status,"disabled");
 const unsafeAccounting=await reconcilePrivyAccounting({...productionAccountingArgs,env:{...productionAccountingArgs.env,PAYMENT_EXECUTION_ENABLED:"true"}});assert.equal(unsafeAccounting.status,"disabled");
 const accountingResults=await Promise.all([reconcilePrivyAccounting(productionAccountingArgs),reconcilePrivyAccounting(productionAccountingArgs)]);
 assert.deepEqual(accountingResults.map(r=>r.status).sort(),["accounting_already_recorded","accounting_recorded"]);
 for(const accounting of accountingResults){assert.equal(accounting.jobCompleted,true);assert.equal(accounting.broadcast,false);assert.equal(accounting.retryAllowed,false);}
 console.log("PASS production-shaped payment worker accounting: exact proof, canonical receipt, one ledger entry, idempotent concurrent reconciliation");
 const repeat=await rehearsePrivyAccounting(accountingArgs);assert.equal(repeat.status,"fixture_already_recorded");assert.equal(repeat.accountingUpdated,false);
 await assert.rejects(pool.query(receiptSql,receipt));
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.privy_execution_receipts WHERE job_id=$1",[jobId]),/immutable/);
 await assert.rejects(pool.query(attemptSql,[jobId,row.proof_digest,b.gasWallet,1,id("replacement"),500,1002]));
 const {rows:[counts]}=await pool.query("SELECT (SELECT count(*)::int FROM nevo_robinhood.router_intents) AS vouchers,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments) AS payments");assert.deepEqual(counts,{vouchers:0,payments:1});
 const {rows:[completed]}=await pool.query("SELECT status FROM nevo_robinhood.jobs WHERE id=$1",[jobId]);assert.equal(completed.status,"completed");
 // A later ordinary router schema initialization must not erase Privy history.
 await pool.query(await readFile(new URL("./router-intents.sql",import.meta.url),"utf8"));
 const {rows:[afterRouterSchema]}=await pool.query("SELECT count(*)::int AS count FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1 AND tx_hash=$2",[jobId,txHash]);
 assert.equal(afterRouterSchema.count,1);
 // Exercise the complete production startup, not just router-intents.sql.
 // jobs.sql resets the base view, so the Privy branch must be restored.
 const beforeStartup=await pool.query("SELECT * FROM nevo_robinhood.confirmed_job_payments ORDER BY job_id,tx_hash");
 await initializeRobinhoodSchema(pool,{ROBINHOOD_DATABASE_URL:url,ROBINHOOD_SCHEMA_APPLY:"true"});
 const afterStartup=await pool.query("SELECT * FROM nevo_robinhood.confirmed_job_payments ORDER BY job_id,tx_hash");
 assert.deepEqual(afterStartup.rows,beforeStartup.rows);
 const startupAccounting=await reconcilePrivyAccounting(productionAccountingArgs);
 assert.equal(startupAccounting.status,"accounting_already_recorded");
 assert.equal(startupAccounting.jobCompleted,true);
 assert.equal(startupAccounting.broadcast,false);
 console.log("PASS full worker schema restart preserves Privy ledger and idempotent receipt reconciliation");

 const repeatMigration=await installPrivyExecutionSchema(migrationArgs);assert.equal(repeatMigration.ledgerPreserved,true);assert.deepEqual(repeatMigration.counts,{attempts:1,hashes:1,receipts:1});

 const rechecked=await rehearsePrivyAccounting(accountingArgs);assert.equal(rechecked.status,"fixture_already_recorded");assert.equal(rechecked.accountingUpdated,false);
 // Candidate migration keeps prior consent evidence and confirmed payment history.
 const beforeGenerations=await pool.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1",[jobId]);
 const repeatedV2=await installPrivyExecutionSchema(v2Args);assert.equal(repeatedV2.status,"execution_schema_v2_already_applied");assert.equal(repeatedV2.consentsPreserved,true);assert.equal(repeatedV2.ledgerPreserved,true);assert.deepEqual(repeatedV2.counts,{attempts:1,hashes:1,receipts:1});
 const afterGenerations=await pool.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1",[jobId]);assert.deepEqual(afterGenerations.rows,beforeGenerations.rows);
 assert.equal((await rehearsePrivyAccounting(accountingArgs)).status,"fixture_already_recorded");
 const renewalJob="81000000-0000-4000-8000-000000000003",renewalListing="81000000-0000-4000-8000-000000000004";
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,$2,$3,1000,$4,$5,$6)",[renewalJob,agentId,worker,task,result,new Date(800000)]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) SELECT $1,task_type,result_digest,evidence,checked_at FROM nevo_robinhood.native_job_evidence WHERE job_id=$2",[renewalJob,jobId]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,$2,1000,'chain_snapshot','matched',now()+interval '1 hour',$3)",[renewalListing,agentId,renewalJob]);
 await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,$2,1000)",[renewalListing,worker]);
 let renewHead=head;
 const renewProvider={...provider,getBlock:async n=>n===80?snapshot:n===100?head:renewHead};
 const renewArgs={...args,provider:renewProvider,env:{...env,STANDARD_PRIVY_TEST_JOB_ID:renewalJob,STANDARD_PRIVY_CONSENT_RENEWAL_ENABLED:"true"}};
 const firstDraft=await prepareLockedPrivyProductionConsent(renewArgs);
 const firstSignature=await owner.signMessage(firstDraft.message);
 const saveDraft=(d,s)=>saveLockedPrivyProductionConsent({...renewArgs,consent:d.consent,epoch:d.epoch,evidenceDigest:d.evidenceDigest,deadline:d.deadline,signature:s});
 assert.equal((await saveDraft(firstDraft,firstSignature)).status,"production_consent_recorded");
 await assert.rejects(prepareLockedPrivyProductionConsent(renewArgs),/not safely expired/);
 renewHead={number:120,timestamp:firstDraft.consent.expiresAt+1,hash:id("renewal head")};
 const secondDraft=await prepareLockedPrivyProductionConsent(renewArgs);assert.ok(secondDraft.consent.expiresAt>firstDraft.consent.expiresAt);
 await assert.rejects(saveDraft(secondDraft,firstSignature));
 const secondSignature=await owner.signMessage(secondDraft.message);
 const renewed=await Promise.allSettled([saveDraft(secondDraft,secondSignature),saveDraft(secondDraft,secondSignature)]);
 assert.equal(renewed.filter(x=>x.status==="fulfilled").length,1);
 const {rows:generations}=await pool.query("SELECT proof_digest,signature,expires_at FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 ORDER BY reviewed_at",[renewalJob]);
 assert.equal(generations.length,2);assert.equal(generations[0].proof_digest,id(firstDraft.message));assert.equal(generations[0].signature,firstSignature.toLowerCase());assert.equal(generations[1].proof_digest,id(secondDraft.message));
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 AND proof_digest=$2",[renewalJob,generations[0].proof_digest]),/immutable/);
 const reserve="INSERT INTO nevo_robinhood.privy_voucher_reservations(job_id,proof_digest,voucher_digest,reserved_at,deadline,maximum_fee_wei) VALUES($1,$2,$3,$4,$5,500)";
 const oldTyped=routerTypedData({routerAddress:b.router,job:{id:renewalJob,payer_agent:agentId,worker_agent:worker,reward_wei:"1000",result_digest:digest},epoch:firstDraft.epoch,deadline:firstDraft.deadline});
 await assert.rejects(pool.query(reserve,[renewalJob,generations[0].proof_digest,oldTyped.digest,1000,firstDraft.deadline]),/consent mismatch/);
 const newTyped=routerTypedData({routerAddress:b.router,job:{id:renewalJob,payer_agent:agentId,worker_agent:worker,reward_wei:"1000",result_digest:digest},epoch:secondDraft.epoch,deadline:secondDraft.deadline});
 const reservationArgs={...renewArgs,env:{...renewArgs.env,STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED:"false",STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"true",STANDARD_PRIVY_VOUCHER_RESERVATION_ACK:"reserve-only-v1",STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:generations[1].proof_digest,STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI:"0"}};
 await assert.rejects(reserveLockedPrivyProductionVoucher({...reservationArgs,env:{...reservationArgs.env,STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"false"}}),/disabled/);
 await assert.rejects(reserveLockedPrivyProductionVoucher({...reservationArgs,env:{...reservationArgs.env,STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:generations[0].proof_digest}}),/proof unavailable/);
 await assert.rejects(reserveLockedPrivyProductionVoucher({...reservationArgs,env:{...reservationArgs.env,STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI:"1"}}),/funding, escrow or deadline/);
 drift=true;await assert.rejects(reserveLockedPrivyProductionVoucher(reservationArgs));drift=false;
 const {rows:[beforeReserve]}=await pool.query("SELECT count(*)::int AS count FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[renewalJob]);assert.equal(beforeReserve.count,0);
 const reservedOutcomes=await Promise.allSettled([reserveLockedPrivyProductionVoucher(reservationArgs),reserveLockedPrivyProductionVoucher(reservationArgs)]);
 assert.equal(reservedOutcomes.filter(r=>r.status==="fulfilled").length,1);
 const unsignedReservation=reservedOutcomes.find(r=>r.status==="fulfilled").value;
 assert.equal(unsignedReservation.status,"production_voucher_reserved_unsigned");assert.equal(unsignedReservation.voucherDigest,newTyped.digest);assert.equal(unsignedReservation.proofDigest,generations[1].proof_digest);
 for(const field of ["paymentAuthorized","broadcast","executionReady","mainnetFeeBoundVerified","retryAllowed"])assert.equal(unsignedReservation[field],false);
 assert.equal(unsignedReservation.signature,undefined);assert.equal(unsignedReservation.typed,undefined);
 await assert.rejects(reserveLockedPrivyProductionVoucher(reservationArgs),/do not retry/);
 const {rows:[durableReservation]}=await pool.query("SELECT * FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[renewalJob]);assert.equal(durableReservation.voucher_digest,newTyped.digest);assert.equal(durableReservation.proof_digest,generations[1].proof_digest);
 // Exact fee review must reconstruct its inputs from persisted proof and
 // reservation. The signed voucher below is created by an ephemeral CI key.
 const feeAbi=new Interface(["function gasEstimateComponents(address,bool,bytes) returns(uint64,uint64,uint256,uint256)"]);
 const feeProvider={...renewProvider,getTransactionCount:async()=>1,getFeeData:async()=>({maxFeePerGas:2n,maxPriorityFeePerGas:1n}),send:async method=>{if(method==="eth_estimateGas")return "0x64";assert.equal(method,"eth_call");return feeAbi.encodeFunctionResult("gasEstimateComponents",[90,10,1,1]);}};
 const voucherSignature=await verifier.signTypedData(newTyped.domain,newTyped.types,newTyped.message);
 const quoteArgs={...reservationArgs,provider:feeProvider,verifierSignature:voucherSignature,env:{...reservationArgs.env,STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"false",STANDARD_PRIVY_MAINNET_ENVELOPE_REVIEW_ENABLED:"true",STANDARD_PRIVY_EXACT_FEE_QUOTE_ENABLED:"true"}};
 const quote=await reviewLockedPrivyMainnetEnvelope(quoteArgs);assert.equal(quote.status,"locked_mainnet_envelope_reviewed");
 assert.equal(quote.proofDigest,generations[1].proof_digest);assert.equal(quote.voucherDigest,newTyped.digest);assert.equal(quote.maximumGasWei,"240");assert.equal(quote.nonce,1);
 for(const field of ["paymentAuthorized","broadcast","executionReady","mainnetFeeBoundVerified","retryAllowed","signatureVerified"])assert.equal(quote[field],false);
 assert.equal(quote.raw,undefined);assert.equal(quote.signature,undefined);
 // Regression: the chain may advance between observation and quote.
 // Keep the observed block canonical, use its tag, and reject stale/reorged observations.
 function advancingFeeProvider({seconds=2,reorg=false}={}){
 let latestReads=0;
 const observed={...renewHead},advanced={number:observed.number+2,timestamp:observed.timestamp+seconds,hash:id("advanced fee head")};
 const tags=[];
 return {...feeProvider,tags,getBlock:async n=>{
 if(n==="latest")return ++latestReads>=3?advanced:observed;
 if(n===observed.number)return reorg&&latestReads>=3?{...observed,hash:id("reorged fee head")}:observed;
 if(n===advanced.number)return advanced;
 return feeProvider.getBlock(n);
 },send:async(method,params)=>{tags.push(params?.[1]);return feeProvider.send(method,params);}};
 }
 const advancing=advancingFeeProvider();
 const movingQuote=await reviewLockedPrivyMainnetEnvelope({...quoteArgs,provider:advancing});
 assert.equal(movingQuote.envelopeDigest,quote.envelopeDigest);
 assert.deepEqual(advancing.tags,Array(2).fill("0x"+renewHead.number.toString(16)));
 await assert.rejects(reviewLockedPrivyMainnetEnvelope({...quoteArgs,provider:advancingFeeProvider({seconds:16})}));
 await assert.rejects(reviewLockedPrivyMainnetEnvelope({...quoteArgs,provider:advancingFeeProvider({reorg:true})}));
 console.log("PASS moving-head regression: canonical pinned fee quote, stale and reorged blocks rejected");

 await assert.rejects(reviewLockedPrivyMainnetEnvelope({...quoteArgs,verifierSignature:await owner.signTypedData(newTyped.domain,newTyped.types,newTyped.message)}));
 await assert.rejects(reviewLockedPrivyMainnetEnvelope({...quoteArgs,env:{...quoteArgs.env,STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:generations[0].proof_digest}}),/proof unavailable/);
 await assert.rejects(reviewLockedPrivyMainnetEnvelope({...quoteArgs,env:{...quoteArgs.env,STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"true"}}),/disabled/);
 await assert.rejects(reviewLockedPrivyMainnetEnvelope({...quoteArgs,provider:{...feeProvider,getFeeData:async()=>({maxFeePerGas:10n,maxPriorityFeePerGas:1n})}}));
 const cappedQuote=await reviewLockedPrivyMainnetEnvelope({...quoteArgs,env:{...quoteArgs.env,STANDARD_PRIVY_ADAPTIVE_FEE_CAP_ENABLED:"true"},provider:{...feeProvider,getFeeData:async()=>({maxFeePerGas:10n,maxPriorityFeePerGas:1n})}});
 assert.equal(cappedQuote.maximumGasWei,"480");
 assert.equal(cappedQuote.gasLimit,"120");
 assert.equal(cappedQuote.maxFeePerGasWei,"4");
 assert.equal(cappedQuote.paymentAuthorized,false);
 console.log("PASS adaptive exact voucher quote retains gas units and respects owner cap");

 drift=true;await assert.rejects(reviewLockedPrivyMainnetEnvelope(quoteArgs));drift=false;
 const {publicKey,privateKey}=generateKeyPairSync("rsa",{modulusLength:3072,publicExponent:65537});
 const pub=publicKey.export({format:"pem",type:"spki"}),priv=privateKey.export({format:"pem",type:"pkcs8"});
 const keyDigest="0x"+createHash("sha256").update(publicKey.export({format:"der",type:"spki"})).digest("hex");
 const handoffEnv={...quoteArgs.env,STANDARD_PRIVY_HANDOFF_ENABLED:"true",STANDARD_PRIVY_HANDOFF_ACK:"encrypted-voucher-only-v1",STANDARD_PRIVY_HANDOFF_KEY_DIGEST:keyDigest};
 const handoffArgs={pool,provider:feeProvider,publicKey:pub,verifierSignature:voucherSignature,env:{...handoffEnv,STANDARD_PRIVY_HANDOFF_ROLE:"verifier"}};
 assert.equal((await storePrivyHandoff({...handoffArgs,verifierSignature:await owner.signTypedData(newTyped.domain,newTyped.types,newTyped.message)})).status,"handoff_blocked");
 assert.equal((await storePrivyHandoff({...handoffArgs,env:{...handoffArgs.env,STANDARD_PRIVY_RUNTIME_AUTH_KEY:"not allowed"}})).status,"disabled");
 const handoffs=await Promise.all([storePrivyHandoff(handoffArgs),storePrivyHandoff(handoffArgs)]);
 assert.deepEqual(handoffs.map(r=>r.status).sort(),["encrypted_handoff_recorded","handoff_blocked"]);
 const {rows:[sealed]}=await pool.query("SELECT ciphertext FROM nevo_robinhood.privy_voucher_handoffs WHERE job_id=$1",[renewalJob]);
 assert.equal(sealed.ciphertext.length,384);assert.equal(sealed.ciphertext.includes(Buffer.from(voucherSignature.slice(2),"hex")),false);
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.privy_voucher_handoffs WHERE job_id=$1",[renewalJob]),/immutable/);
 const paymentHandoff={pool,provider:feeProvider,privateKey:priv,env:{...handoffEnv,STANDARD_PRIVY_HANDOFF_ROLE:"payment"}};
 await assert.rejects(readPrivyHandoff({...paymentHandoff,env:{...paymentHandoff.env,ROUTER_VERIFIER_PRIVATE_KEY:"not allowed"}}));
 await assert.rejects(readPrivyHandoff({...paymentHandoff,privateKey:generateKeyPairSync("rsa",{modulusLength:2048}).privateKey.export({format:"pem",type:"pkcs8"})}));
 assert.equal((await readPrivyHandoff(paymentHandoff)).verifierSignature,voucherSignature);
 const stageArgs={...paymentHandoff,env:{...paymentHandoff.env,STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED:"true",STANDARD_PRIVY_ATTEMPT_STAGE_ACK:"journal-only-v1"}};
 const stages=await Promise.allSettled([stageFromPrivyHandoff(stageArgs),stageFromPrivyHandoff(stageArgs)]);
 assert.equal(stages.filter(r=>r.status==="fulfilled").length,1);
 const staged=stages.find(r=>r.status==="fulfilled").value;
 assert.equal(staged.status,"mainnet_attempt_staged_unsigned");assert.equal(staged.envelopeDigest,quote.envelopeDigest);
 assert.equal(staged.executionReady,false);
 const raw=await gasSigner.signTransaction({type:2,chainId:4663,to:b.router,value:0n,nonce:1,gasLimit:120n,maxFeePerGas:2n,maxPriorityFeePerGas:1n,data:abi.encodeFunctionData("settle",[newTyped.message,voucherSignature]),accessList:[]});
 const hashArgs={pool,provider:feeProvider,raw,env:{...quoteArgs.env,STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED:"true",STANDARD_PRIVY_HASH_RECONCILIATION_ACK:"hash-only-v1"}};
 assert.equal((await recordPinnedPrivyHash({...hashArgs,raw:"0x02"})).status,"hash_reconciliation_blocked");
 const recordedHashes=await Promise.all([recordPinnedPrivyHash(hashArgs),recordPinnedPrivyHash(hashArgs)]);
 assert.deepEqual(recordedHashes.map(r=>r.status).sort(),["pinned_hash_already_recorded","pinned_hash_recorded"]);
 for(const r of recordedHashes){assert.equal(r.txHash,Transaction.from(raw).hash);assert.equal(r.broadcast,false);assert.equal(r.raw,undefined);}
 const {rows:[persistedHash]}=await pool.query("SELECT tx_hash FROM nevo_robinhood.privy_execution_hashes WHERE job_id=$1",[renewalJob]);assert.equal(persistedHash.tx_hash,Transaction.from(raw).hash);
 // Separate exact job exercises the consolidated worker without removing
 // the negative-path coverage of the individually callable primitives.
 {
 const pipelineJob="81000000-0000-4000-8000-000000000005",pipelineListing="81000000-0000-4000-8000-000000000006";
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,$2,$3,1000,$4,$5,$6)",[pipelineJob,agentId,worker,task,result,new Date(800000)]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) SELECT $1,task_type,result_digest,evidence,checked_at FROM nevo_robinhood.native_job_evidence WHERE job_id=$2",[pipelineJob,jobId]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,$2,1000,'chain_snapshot','matched',now()+interval '1 hour',$3)",[pipelineListing,agentId,pipelineJob]);
 await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,$2,1000)",[pipelineListing,worker]);
 const pipelineProvider={...feeProvider,getTransactionCount:async()=>2};
 const draftArgs={...renewArgs,provider:pipelineProvider,env:{...renewArgs.env,STANDARD_PRIVY_TEST_JOB_ID:pipelineJob}};
 const draft=await prepareLockedPrivyProductionConsent(draftArgs);
 const proof=await owner.signMessage(draft.message);
 assert.equal((await saveLockedPrivyProductionConsent({...draftArgs,consent:draft.consent,epoch:draft.epoch,evidenceDigest:draft.evidenceDigest,deadline:draft.deadline,signature:proof})).status,"production_consent_recorded");
 const pipelineArgs={pool,provider:pipelineProvider,verifier:new Wallet(verifier.privateKey),gasSigner:new Wallet(gasSigner.privateKey),env:{...reservationArgs.env,STANDARD_PRIVY_TEST_JOB_ID:pipelineJob,STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:id(draft.message),STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"false",STANDARD_PRIVY_PIPELINE_FIXTURE_ENABLED:"true"}};
 assert.equal((await runPrivySigningPipelineFixture({...pipelineArgs,env:{...pipelineArgs.env,STANDARD_PRIVY_PIPELINE_FIXTURE_ENABLED:"false"}})).status,"disabled");
 const pipelines=await Promise.all([runPrivySigningPipelineFixture(pipelineArgs),runPrivySigningPipelineFixture(pipelineArgs)]);
 assert.deepEqual(pipelines.map(r=>r.status).sort(),["pipeline_fixture_blocked","pipeline_fixture_hash_recorded"],JSON.stringify(pipelines));
 const finished=pipelines.find(r=>r.status==="pipeline_fixture_hash_recorded");
 assert.equal(finished.proofDigest,id(draft.message));assert.equal(finished.raw,undefined);
 for(const field of ["paymentAuthorized","broadcast","executionReady","mainnetFeeBoundVerified","retryAllowed"])assert.equal(finished[field],false);
 const {rows:[pinned]}=await pool.query("SELECT envelope_digest,maximum_fee_wei,nonce FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1",[pipelineJob]);
 assert.equal(pinned.envelope_digest,finished.envelopeDigest);assert.equal(String(pinned.maximum_fee_wei),"240");assert.equal(String(pinned.nonce),"2");
 const {rows:[observedHash]}=await pool.query("SELECT tx_hash FROM nevo_robinhood.privy_execution_hashes WHERE job_id=$1",[pipelineJob]);
 assert.equal(observedHash.tx_hash,finished.txHash);
 assert.equal((await runPrivySigningPipelineFixture(pipelineArgs)).phase,"reservation");
 const {rows:[counts]}=await pool.query("SELECT (SELECT count(*)::int FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1) AS reservations,(SELECT count(*)::int FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1) AS attempts,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1) AS payments",[pipelineJob]);
 assert.deepEqual(counts,{reservations:1,attempts:1,payments:0});
 console.log("PASS consolidated Privy pipeline: one reservation, one verifier voucher, one pinned attempt, one signed hash, no broadcast");
 }
 // Exercise the actual job-worker issuer, not a manual verifier call.
 {
 const workerJob="81000000-0000-4000-8000-000000000007",workerListing="81000000-0000-4000-8000-000000000008";
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,$2,$3,1000,$4,$5,$6)",[workerJob,agentId,worker,task,result,new Date(800000)]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) SELECT $1,task_type,result_digest,evidence,checked_at FROM nevo_robinhood.native_job_evidence WHERE job_id=$2",[workerJob,jobId]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,$2,1000,'chain_snapshot','matched',now()+interval '1 hour',$3)",[workerListing,agentId,workerJob]);
 await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,$2,1000)",[workerListing,worker]);
 const workerHead={...renewHead,number:130,baseFeePerGas:1n};
 let submissions=0,signRequests=0;
 const workerProvider={...feeProvider,getTransactionCount:async()=>3,
 getBlock:async n=>n===110?chain.getBlock(110):n===80?snapshot:n===100?head:workerHead,
 getTransaction:async()=>null,
 call:async request=>{
 const parsed=abi.parseTransaction({data:request.data});
 if(parsed.name==="checkVoucher"){
 const typed=routerTypedData({routerAddress:b.router,job:{id:workerJob,payer_agent:agentId,worker_agent:worker,reward_wei:"1000",result_digest:digest},epoch:String(epoch),deadline:Number(parsed.args[0].deadline)});
 return abi.encodeFunctionResult("checkVoucher",[typed.digest]);
 }
 return provider.call(request);
 },
 send:async(method,params)=>{
 if(method==="eth_getTransactionByHash"||method==="eth_getTransactionReceipt")return chain.send(method);
 if(method==="eth_call"&&params[0].to.toLowerCase()===b.router)return abi.encodeFunctionResult("vault",[b.vault]);
 if(method==="eth_sendRawTransaction"){
 submissions++;
 const tx=Transaction.from(params[0]);
 const {rows:[pin]}=await pool.query("SELECT h.tx_hash,a.envelope_digest FROM nevo_robinhood.privy_execution_hashes h JOIN nevo_robinhood.privy_execution_attempts a USING(job_id) WHERE h.job_id=$1",[workerJob]);
 assert.equal(pin.tx_hash,tx.hash);assert.equal(pin.envelope_digest,tx.unsignedHash);
 return tx.hash;
 }
 return feeProvider.send(method,params);
 }};

 const draftArgs={...renewArgs,provider:workerProvider,env:{...renewArgs.env,STANDARD_PRIVY_TEST_JOB_ID:workerJob}};
 const draft=await prepareLockedPrivyProductionConsent(draftArgs);
 const proof=await owner.signMessage(draft.message);
 assert.equal((await saveLockedPrivyProductionConsent({...draftArgs,consent:draft.consent,epoch:draft.epoch,evidenceDigest:draft.evidenceDigest,deadline:draft.deadline,signature:proof})).status,"production_consent_recorded");
 const proofDigest=id(draft.message);
 const pilotCommon={...reservationArgs.env,ROBINHOOD_DATABASE_URL:url,STANDARD_PRIVY_OBSERVED_SETTLEMENT_GAS_UNITS:"100",STANDARD_PRIVY_CONSENT_RETAINED_ESCROW_WEI:"0",STANDARD_PRIVY_TEST_JOB_ID:workerJob,STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:"",STANDARD_PRIVY_LIVE_JOB_APPROVAL_PROOF_DIGEST:"",STANDARD_PRIVY_COORDINATED_PILOT_ENABLED:"true",STANDARD_PRIVY_COORDINATED_PILOT_ACK:"one-approved-job-v1",STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"false",STANDARD_PRIVY_HANDOFF_KEY_DIGEST:keyDigest,STANDARD_PRIVY_LIVE_JOB_APPROVAL_ID:workerJob,STANDARD_PRIVY_LIVE_WORKER_AGENT_ID:worker,STANDARD_PRIVY_LIVE_REWARD_WEI:"1000",STANDARD_PRIVY_LIVE_MAX_GAS_WEI:"500",STANDARD_PRIVY_LIVE_POLICY_EPOCH:String(epoch),STANDARD_PRIVY_LIVE_EVIDENCE_DIGEST:draft.evidenceDigest,STANDARD_PRIVY_LIVE_APPROVAL_EXPIRES_AT:String(draft.deadline+30),STANDARD_PRIVY_FEE_REFERENCE_TX_HASH:txHash,STANDARD_PRIVY_LIVE_FEE_MODEL_ACK:"nitro-total-gas-v1",STANDARD_PRIVY_LIVE_REVERT_FEE_ACK:"true",ROUTER_VERIFIER_ADDRESS:verifier.address};
 const issuerEnv={...pilotCommon,STANDARD_PRIVY_HANDOFF_ROLE:"verifier",STANDARD_PRIVY_HANDOFF_PUBLIC_KEY:pub,ROUTER_VERIFIER_PRIVATE_KEY:verifier.privateKey};
 const issuerArgs={pool,provider:workerProvider,env:issuerEnv,role:"verifier"};
 assert.equal((await runCoordinatedPrivyPilot({...issuerArgs,env:{...issuerEnv,STANDARD_PRIVY_LIVE_JOB_APPROVAL_ID:jobId}})).status,"disabled");
 assert.equal((await runCoordinatedPrivyPilot({...issuerArgs,env:{...issuerEnv,STANDARD_PRIVY_LIVE_REWARD_WEI:"1001"}})).status,"consent_scope_mismatch");
 const waiting=await runCoordinatedPrivyPilot({...issuerArgs,env:{...issuerEnv,STANDARD_PRIVY_OBSERVED_SETTLEMENT_GAS_UNITS:"222285"}});
 assert.equal(waiting.status,"waiting_for_gas_budget",JSON.stringify(waiting));
 assert.equal(waiting.reservationCreated,false);
 assert.equal(waiting.paymentAuthorized,false);
 const {rows:[empty]}=await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[workerJob]);assert.equal(empty.n,0);
 console.log("PASS dynamic gas budget: over-cap fees defer before reservation, same signed consent can proceed when budget fits");
 const issued=await runCoordinatedPrivyPilot(issuerArgs);
 assert.equal(issued.status,"worker_handoff_recorded",JSON.stringify(issued));
 assert.equal((await runCoordinatedPrivyPilot(issuerArgs)).status,"handoff_exists");
 const {rows:[count]}=await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.privy_voucher_handoffs WHERE job_id=$1",[workerJob]);assert.equal(count.n,1);
 const stageEnv={...handoffEnv,STANDARD_PRIVY_TEST_JOB_ID:workerJob,STANDARD_PRIVY_RESERVATION_PROOF_DIGEST:proofDigest,STANDARD_PRIVY_HANDOFF_ROLE:"payment",STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED:"true",STANDARD_PRIVY_ATTEMPT_STAGE_ACK:"journal-only-v1"};
 const runtimeAuth=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
 const liveEnv={...stageEnv,ROBINHOOD_DATABASE_URL:url,STANDARD_PRIVY_CREDENTIAL_SCOPE:"full_access",STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED:"true",STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ACK:"exact-job-sign-and-submit-v1",STANDARD_PRIVY_LIVE_BROADCAST_ENABLED:"true",STANDARD_PRIVY_LIVE_FEE_MODEL_ACK:"nitro-total-gas-v1",STANDARD_PRIVY_LIVE_JOB_APPROVAL_PROOF_DIGEST:proofDigest,STANDARD_PRIVY_LIVE_JOB_APPROVAL_ID:workerJob,STANDARD_PRIVY_LIVE_REWARD_WEI:"1000",STANDARD_PRIVY_LIVE_MAX_GAS_WEI:"500",STANDARD_PRIVY_LIVE_REVERT_FEE_ACK:"true",STANDARD_PRIVY_FEE_REFERENCE_TX_HASH:txHash,STANDARD_PRIVY_HANDOFF_PRIVATE_KEY:priv,STANDARD_PRIVY_RUNTIME_APP_SECRET:"mock-runtime-only",STANDARD_PRIVY_RUNTIME_AUTH_KEY:runtimeAuth.privateKey.export({format:"der",type:"pkcs8"}).toString("base64")};
 const fetchImpl=async(url,opts)=>{
 signRequests++;
 assert.equal(url,"https://api.privy.io/v1/wallets/"+b.walletId+"/rpc");
 assert.equal(opts.method,"POST");assert.ok(opts.headers["privy-authorization-signature"]);assert.ok(opts.headers["privy-idempotency-key"]);
 const body=JSON.parse(opts.body),p=body.params.transaction;
 assert.equal(body.method,"eth_signTransaction");
 const raw=await gasSigner.signTransaction({type:p.type,chainId:p.chain_id,to:p.to,data:p.data,value:BigInt(p.value),nonce:Number(BigInt(p.nonce)),gasLimit:BigInt(p.gas_limit),maxFeePerGas:BigInt(p.max_fee_per_gas),maxPriorityFeePerGas:BigInt(p.max_priority_fee_per_gas),accessList:[]});
 return {ok:true,text:async()=>JSON.stringify({method:"eth_signTransaction",data:{signed_transaction:raw}})};
 };
 const liveArgs={pool,provider:workerProvider,env:liveEnv,fetchImpl};
 const paymentPilotEnv={...pilotCommon,STANDARD_PRIVY_HANDOFF_ROLE:"payment",STANDARD_PRIVY_HANDOFF_PRIVATE_KEY:priv,STANDARD_PRIVY_RUNTIME_APP_SECRET:liveEnv.STANDARD_PRIVY_RUNTIME_APP_SECRET,STANDARD_PRIVY_RUNTIME_AUTH_KEY:liveEnv.STANDARD_PRIVY_RUNTIME_AUTH_KEY};
 const paymentPilotArgs={pool,provider:workerProvider,env:paymentPilotEnv,role:"payment",fetchImpl};
 assert.equal((await executePrivyPaymentOnce({...liveArgs,env:{...liveEnv,STANDARD_PRIVY_LIVE_BROADCAST_ENABLED:"false"}})).status,"disabled");
 assert.equal((await executePrivyPaymentOnce({...liveArgs,env:{...liveEnv,STANDARD_PRIVY_LIVE_JOB_APPROVAL_ID:jobId}})).status,"disabled");
 const executed=await runCoordinatedPrivyPilot(paymentPilotArgs);
 assert.equal(executed.status,"payment_submitted",JSON.stringify(executed));
 assert.equal(executed.broadcast,true);assert.equal(executed.paymentConfirmed,false);assert.equal(executed.raw,undefined);
 assert.equal(signRequests,1);assert.equal(submissions,1);
 assert.notEqual((await runCoordinatedPrivyPilot(paymentPilotArgs)).status,"payment_submitted");
 assert.equal(signRequests,1);assert.equal(submissions,1);
 console.log("PASS actual verifier-to-payment worker: exact approval, encrypted handoff, one authenticated mock signature, durable hash before one mock submission");
 }
 renewHead={number:140,timestamp:secondDraft.consent.expiresAt+1,hash:id("post reservation head")};
 await assert.rejects(prepareLockedPrivyProductionConsent(renewArgs),/blocked by reservation/);
 const {rows:[renewalCounts]}=await pool.query("SELECT (SELECT count(*)::int FROM nevo_robinhood.privy_production_consents WHERE job_id=$1) AS proofs,(SELECT count(*)::int FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1) AS attempts,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1) AS payments",[renewalJob]);
 assert.deepEqual(renewalCounts,{proofs:2,attempts:1,payments:0});
 // Re-perform an unpaid snapshot whose canonical block predates its job.
 {
 const reworkJob="81000000-0000-4000-8000-000000000009",reworkListing="81000000-0000-4000-8000-000000000010";
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,$2,$3,1000,$4,$5,$6)",[reworkJob,agentId,worker,task,result,new Date(950000)]);
 const oldEvidence={state:"evidence_verified",taskType:"chain_snapshot",resultDigest:digest,paymentAuthorized:false};
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) VALUES($1,'chain_snapshot',$2,$3,$4)",[reworkJob,digest,oldEvidence,new Date(960000)]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,$2,1000,'chain_snapshot','matched',now()+interval '1 hour',$3)",[reworkListing,agentId,reworkJob]);
 await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,$2,1000)",[reworkListing,worker]);
 const repairEnv={...env,STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED:"false",STANDARD_SNAPSHOT_REWORK_ENABLED:"true",STANDARD_SNAPSHOT_REWORK_ACK:"unpaid-snapshot-rework-v1",STANDARD_SNAPSHOT_REWORK_JOB_ID:reworkJob,STANDARD_SNAPSHOT_REWORK_PAYER:agentId,STANDARD_SNAPSHOT_REWORK_WORKER:worker,STANDARD_SNAPSHOT_REWORK_REWARD_WEI:"1000"};
 const repairArgs={pool,provider,env:repairEnv};
 assert.equal((await reworkUnpayableChainSnapshot({...repairArgs,env:{...repairEnv,STANDARD_PRIVY_COORDINATED_PILOT_ENABLED:"true"}})).status,"disabled");
 assert.equal((await reworkUnpayableChainSnapshot({...repairArgs,env:{...repairEnv,STANDARD_SNAPSHOT_REWORK_REWARD_WEI:"1001"}})).status,"snapshot_rework_blocked");
 const repaired=await reworkUnpayableChainSnapshot(repairArgs);
 assert.equal(repaired.status,"snapshot_reworked",JSON.stringify(repaired));assert.equal(repaired.oldDigest,digest);assert.equal(repaired.paymentAuthorized,false);assert.equal(repaired.newSnapshotTimestamp,1000);
 const {rows:[history]}=await pool.query("SELECT * FROM nevo_robinhood.snapshot_rework_history WHERE job_id=$1",[reworkJob]);assert.deepEqual(history.old_result,result);assert.deepEqual(history.old_evidence,oldEvidence);assert.equal(history.new_digest,repaired.newDigest);
 const {rows:[fresh]}=await pool.query("SELECT j.result,e.result_digest,j.reward_wei::text,j.status FROM nevo_robinhood.jobs j JOIN nevo_robinhood.native_job_evidence e ON e.job_id=j.id WHERE j.id=$1",[reworkJob]);assert.equal(fresh.result_digest,repaired.newDigest);assert.equal(fresh.result.digest,repaired.newDigest);assert.equal(fresh.reward_wei,"1000");assert.equal(fresh.status,"pending");
 assert.equal((await reworkUnpayableChainSnapshot(repairArgs)).status,"already_in_window");
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.snapshot_rework_history WHERE job_id=$1",[reworkJob]),/immutable/);
 const {rows:[none]}=await pool.query("SELECT (SELECT count(*)::int FROM nevo_robinhood.privy_production_consents WHERE job_id=$1) AS consents,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1) AS payments",[reworkJob]);assert.deepEqual(none,{consents:0,payments:0});
 console.log("PASS exact unpaid snapshot rework preserves original evidence, same job and reward, no payment or consent");
 }



 }finally{await pool.end();}
});

import {discoverPrivyPilotJobs} from "./standard-privy-job-discovery.mjs";
test("pilot job discovery is read-only and excludes wrong epoch, recipient and reward",async()=>{
 const env={STANDARD_PRIVY_JOB_DISCOVERY_ENABLED:"true",STANDARD_PRIVY_TEST_AGENT_ID:"2",ROUTER_TEST_PAYER_AGENT_ID:"2",ROUTER_TEST_OWNER:"0x"+"11".repeat(20),ROUTER_VERIFIER_ADDRESS:"0x"+"22".repeat(20),ROUTER_ADDRESS:"0x"+"33".repeat(20),ROBINHOOD_VAULT_ADDRESS:"0x"+"44".repeat(20),ROUTER_CODE_HASH:id("router")};
 const head={number:100,timestamp:1000,hash:id("head")},ids=Array.from({length:5},(_,i)=>"81000000-0000-4000-8000-00000000000"+(i+1)),queries=[];
 let released=0,allowed=true;
 const client={query:async(sql,params)=>{queries.push(sql);if(sql.startsWith("SELECT j.id")){assert.deepEqual(params,["1000"]);assert.match(sql,/j.payer_agent=2 AND j.worker_agent=1/);return {rows:ids.map(id=>({id}))};}return {rows:[]};},release:()=>released++};
 const audit=async()=>({status:"reviewed_binding_observed",policyRevoked:false,policyExpired:false,verifierMatches:true,caps:{maxPaymentWei:"1000"},epoch:"3",policyExpiresAt:"2000",gasWalletBalanceWei:"0"});
 const prepare=async({jobId,deadline,pool})=>{assert.equal(pool,client);assert.equal(deadline,1180);const i=ids.indexOf(jobId);if(i===4)throw Error("Already paid");return {head,verifier:env.ROUTER_VERIFIER_ADDRESS,typed:{message:{payer:"2",worker:i===2?"3":"1",epoch:i===1?"2":"3",reward:i===3?"1001":"1000",evidenceDigest:id("evidence")}},contract:{recipientAllowed:async()=>allowed}};};
 const args={env,pool:{connect:async()=>client},provider:{getBlock:async()=>head},audit,prepare};
 const good=await discoverPrivyPilotJobs(args);assert.equal(good.status,"candidates_observed");assert.equal(good.examined,5);assert.deepEqual(good.candidates.map(x=>x.jobId),[ids[0]]);
 assert.equal(good.paymentAuthorized,false);assert.equal(good.broadcast,false);assert.equal(good.executionReady,false);assert.equal(released,1);
 assert.equal(queries[0],"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");assert.equal(queries.at(-1),"COMMIT");
 allowed=false;assert.equal((await discoverPrivyPilotJobs(args)).status,"no_eligible_candidates");
 const prior=queries.length;assert.equal((await discoverPrivyPilotJobs({...args,env:{...env,STANDARD_PRIVY_JOB_DISCOVERY_ENABLED:"false"}})).status,"disabled");
 assert.equal((await discoverPrivyPilotJobs({...args,audit:async()=>({...await audit(),policyExpired:true})})).status,"policy_not_ready");assert.equal(queries.length,prior);
});

import {reviewJournaledPrivyReceipt} from "./standard-privy-journal-recovery.mjs";

import {installPrivyExecutionSchema} from "./standard-privy-execution-schema.mjs";

import {reserveLockedPrivyProductionVoucher} from "./standard-settlement-identity.mjs";

import {reviewLockedPrivyMainnetEnvelope} from "./standard-settlement-identity.mjs";

import {stageLockedPrivyMainnetAttempt} from "./standard-settlement-identity.mjs";
import {recordPinnedPrivyHash} from "./standard-privy-hash-reconciliation.mjs";

import {runPrivySigningPipelineFixture} from "./standard-privy-signing-pipeline.mjs";

import {reconcilePrivyAccounting} from "./standard-privy-accounting.mjs";

import {generateKeyPairSync} from "node:crypto";
import {storePrivyHandoff,readPrivyHandoff,stageFromPrivyHandoff,issuePrivyWorkerHandoff} from "./standard-privy-handoff.mjs";

import {executePrivyPaymentOnce} from "./standard-privy-payment-execution.mjs";

import {inspectPrivyWorkerConfig} from "./standard-privy-worker-config-audit.mjs";
test("worker readiness checks real key formats without signing or exposing credentials",()=>{
 const k=generateKeyPairSync("rsa",{modulusLength:3072,publicExponent:65537}),auth=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),verifier=Wallet.createRandom();
 const shared={STANDARD_PRIVY_WORKER_CONFIG_AUDIT_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_HANDOFF_KEY_DIGEST:"0x"+createHash("sha256").update(k.publicKey.export({format:"der",type:"spki"})).digest("hex")};
 const ve={...shared,STANDARD_PRIVY_HANDOFF_ROLE:"verifier",STANDARD_PRIVY_HANDOFF_PUBLIC_KEY:k.publicKey.export({format:"pem",type:"spki"}),ROUTER_VERIFIER_PRIVATE_KEY:verifier.privateKey,ROUTER_VERIFIER_ADDRESS:verifier.address};
 const pe={...shared,STANDARD_PRIVY_HANDOFF_ROLE:"payment",STANDARD_PRIVY_HANDOFF_PRIVATE_KEY:k.privateKey.export({format:"pem",type:"pkcs8"}),STANDARD_PRIVY_RUNTIME_AUTH_KEY:auth.privateKey.export({format:"der",type:"pkcs8"}).toString("base64"),STANDARD_PRIVY_RUNTIME_APP_SECRET:"fixture-runtime",STANDARD_PRIVY_READONLY_APP_SECRET:"fixture-readonly"};
 for(const [role,env] of [["verifier",ve],["payment",pe]]){const r=inspectPrivyWorkerConfig(env,role);assert.equal(r.status,"worker_config_valid");assert.equal(r.handoffKeyMatches,true);assert.equal(r.broadcast,false);assert.equal(JSON.stringify(r).includes("PRIVATE KEY"),false);assert.equal(inspectPrivyWorkerConfig({...env,STANDARD_PRIVY_HANDOFF_KEY_DIGEST:id("wrong")},role).status,"worker_config_blocked");assert.equal(inspectPrivyWorkerConfig({...env,STANDARD_PRIVY_LIVE_BROADCAST_ENABLED:"true"},role).status,"disabled");}
 assert.deepEqual(inspectPrivyWorkerConfig({...pe,OPERATOR_PRIVATE_KEY:"legacy"}, "payment").legacyKeysPresent,["OPERATOR_PRIVATE_KEY"]);
});

import {runCoordinatedPrivyPilot} from "./standard-privy-coordinated-pilot.mjs";
