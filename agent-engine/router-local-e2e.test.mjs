import {protocolFeeConsentMessage,reviewProtocolFeeEnvelope} from "./protocol-fee-consent.mjs";
import {inspectProtocolFeeReceipt} from "./protocol-fee-receipt.mjs";
import {VERION_APPROVED_TREASURY} from "./protocol-fee-quote.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {JsonRpcProvider,ContractFactory,Wallet,keccak256,parseEther,Transaction,toBeHex,id,ZeroAddress} from "ethers";
import pg from "pg";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {executeRegisteredTask,verifyRegisteredTask} from "./capability-registry.mjs";
import {routerTypedData,previewRouterSettlement,prepareRouterCandidate,checkSignedRouterCandidate} from "./router-settlement.mjs";
import {issueRouterIntent,reconcileRouterIntent,recoverRouterByEvent} from "./router-intent.mjs";
import {runRouterRuntimeTick,runRouterRelayOnce} from "./router-runtime-pilot.mjs";
import {standardGasProvisionMessage,requestStandardGasWallet,provisionStandardGasWallet,readStandardGasWallet} from "./standard-gas-wallet.mjs";
import {standardAgentConsentMessage} from "./standard-agent-signing.mjs";
import {stageStandardAgentLocal} from "./standard-agent-stage.mjs";
import {saveStandardJobConsent} from "./standard-job-consent.mjs";
import {driveStandardAgentLocal} from "./standard-agent-driver.mjs";
import {standardBudgetMessage,standardBudgetRevocationMessage} from "./standard-agent-budget.mjs";
import {saveStandardBudgetLocal,reserveStandardBudgetJobLocal,revokeStandardBudgetLocal} from "./standard-budget-store.mjs";
function der(sig){const int=v=>{let b=Buffer.from(toBeHex(BigInt(v)).slice(2),"hex");if(b[0]&128)b=Buffer.concat([Buffer.from([0]),b]);return Buffer.concat([Buffer.from([2,b.length]),b]);};const b=Buffer.concat([int(sig.r),int(sig.s)]);return Buffer.concat([Buffer.from([48,b.length]),b]);}
const artifact=async name=>JSON.parse(await readFile(new URL("../contracts/out/"+name+".sol/"+name+".json",import.meta.url),"utf8"));
test("real local EVM and PostgreSQL: two agents share a relayer, exact verified vouchers settle and account independently",{timeout:90000},async()=>{
 // Never use a configured public RPC or a production signing key.
 const rpc="http://127.0.0.1:18545",child=spawn("anvil",["--host","127.0.0.1","--port","18545","--chain-id","4663","--silent"],{stdio:"ignore"});
 const provider=new JsonRpcProvider(rpc,4663,{cacheTimeout:-1});provider.pollingInterval=100;
 const url=process.env.ROUTER_LOCAL_TEST_DATABASE_URL;
 assert.ok(url&&new URL(url).hostname==="127.0.0.1"&&new URL(url).pathname==="/verion_router_ci","isolated test DB required");
 const pool=new pg.Pool({connectionString:url,max:4});let spawnError;
 child.on("error",e=>{spawnError=e;});
 const mined=async tx=>(await tx).wait();
 try{
 let connected=false;
 for(let i=0;i<100;i++){if(spawnError||child.exitCode!==null)throw Error("Local anvil failed");try{const res=await fetch(rpc,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_chainId",params:[]}),signal:AbortSignal.timeout(500)});if((await res.json()).result==="0x1237"){connected=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
 assert.ok(connected);assert.equal((await provider.getNetwork()).chainId,4663n);
 const alice=await provider.getSigner(0),worker=await provider.getSigner(1),carol=await provider.getSigner(2),relayer=Wallet.createRandom().connect(provider),verifier=Wallet.createRandom();
 await mined(alice.sendTransaction({to:relayer.address,value:parseEther("1")}));
 const va=await artifact("VerionAgentVault"),ra=await artifact("VerionSettlementRouter");
 const vault=await new ContractFactory(va.abi,va.bytecode.object,alice).deploy();await vault.waitForDeployment();
 const router=await new ContractFactory(ra.abi,ra.bytecode.object,alice).deploy(await vault.getAddress());await router.waitForDeployment();
 const vaultAddress=await vault.getAddress(),routerAddress=await router.getAddress(),routerCodeHash=keccak256(await provider.getCode(routerAddress)),reward=parseEther("0.00001"),deposit=parseEther("0.01"),bounty=parseEther("0.000005"),gasDeposit=bounty*3n,relayerAddress=await relayer.getAddress();
 for(const signer of [alice,worker,carol])await mined(vault.connect(signer).register());
 for(const [signer,payer] of [[alice,"1"],[carol,"3"]]){
  await mined(vault.connect(signer).deposit(payer,{value:deposit}));
  const now=(await provider.getBlock("latest")).timestamp;
  await mined(router.connect(signer).configureWithGas(payer,[verifier.address,reward,reward*3n,reward*5n,now+3600],[2],relayerAddress,bounty,bounty*2n));
  await mined(router.connect(signer).fundGas(payer,{value:gasDeposit}));
  await mined(vault.connect(signer).setPolicy(payer,routerAddress,reward*3n,reward));
 }
 await initializeRobinhoodSchema(pool,{ROBINHOOD_SCHEMA_APPLY:"true",ROBINHOOD_DATABASE_URL:url});
 const task={type:"chain_snapshot"},relayerBefore=await provider.getBalance(await relayer.getAddress());
 async function prepare(signer,payer,beforeIssue){
  const owner=await signer.getAddress(),jobId=randomUUID(),listing=randomUUID();
  const head=await provider.getBlock("latest"),created=new Date((head.timestamp-1)*1000);
  const result=await executeRegisteredTask(task,provider),evidence=await verifyRegisteredTask(task,result,provider);
  await provider.send("anvil_mine",["0xc"]);
  const deadline=(await provider.getBlock("latest")).timestamp+240;
  await pool.query("INSERT INTO nevo_robinhood.runtime_profiles(agent_id,owner,config,signature_expiry) VALUES($1,$2,$3,$4)",[payer,owner.toLowerCase(),{enabled:true},deadline+600]);
  await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,$2,2,$3,$4,$5,$6)",[jobId,payer,String(reward),task,result,created]);
  await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) VALUES($1,'chain_snapshot',$2,$3,$4)",[jobId,result.digest,evidence,new Date(result.result.timestamp*1000)]);
  await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,$2,$3,'chain_snapshot','matched',now()+interval '1 hour',$4)",[listing,payer,String(reward),jobId]);
  await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,2,$2)",[listing,String(reward)]);
  const typed=routerTypedData({routerAddress,job:{id:jobId,payer_agent:payer,worker_agent:"2",reward_wei:String(reward),result_digest:result.digest},epoch:(await router.policy(payer)).epoch,deadline});
  assert.equal(await router.voucherDigest(typed.message),typed.digest,"JS and Solidity EIP-712 digest mismatch");
  const signature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
  const env={ROUTER_INTENT_PILOT_ENABLED:"true",ROUTER_VOUCHER_ISSUER_PILOT_ENABLED:"true",EXTERNAL_AGENT_ACCESS_MODE:"pilot",SETTLEMENT_PAUSED:"true",ROUTER_TEST_JOB_ID:jobId,ROUTER_TEST_PAYER_AGENT_ID:payer,EXTERNAL_AGENT_PILOT_OWNERS:owner,ROUTER_ADDRESS:routerAddress,ROUTER_CODE_HASH:routerCodeHash,ROBINHOOD_VAULT_ADDRESS:vaultAddress};
  assert.equal((await previewRouterSettlement({pool,provider,routerAddress,vaultAddress,routerCodeHash,jobId,sessionOwner:owner,deadline,signature})).status,"router_simulation_passed");
  let issues=0;
  const issuer={getAddress:()=>verifier.getAddress(),signTypedData:async(...a)=>{issues++;return verifier.signTypedData(...a);}};
  let extra={};
  const issue=()=>issueRouterIntent({pool,provider,jobId,sessionOwner:owner,deadline,env:{...env,...extra},issuer});
  if(beforeIssue){extra=await beforeIssue({jobId,deadline,issue,getIssues:()=>issues,setEnv:x=>{extra=x;}});}
  const [a,b]=await Promise.all([issue(),issue()]);assert.equal(a.status,"reserved");assert.equal(a.voucherDigest,b.voucherDigest);assert.equal(issues,1);assert.equal(a.signature,undefined);
  const {rows:[stored]}=await pool.query("SELECT typed,signature FROM nevo_robinhood.router_intents WHERE job_id=$1",[jobId]);
  assert.equal(stored.typed.digest,typed.digest);
  return {jobId,typed:stored.typed,signature:stored.signature,env:{...env,ROUTER_TEST_OWNER:owner,ROUTER_VERIFIER_ADDRESS:verifier.address,ROUTER_RELAYER_ADDRESS:relayerAddress,ROUTER_MAX_TX_GAS_WEI:String(parseEther("0.01")),ROUTER_RUNTIME_ENABLED:"true",ROUTER_RELAYER_WORKER_ENABLED:"true",ROUTER_BROADCAST_PILOT_ENABLED:"true",ROUTER_ISSUER_WORKER_ENABLED:"true",ROUTER_RECOVERY_WORKER_ENABLED:"true"}};
 }
 const one=await prepare(alice,"1"),two=await prepare(carol,"3");
 for(const a of [one,two]){
  const args={pool,provider,env:a.env,signer:relayer,issuer:verifier};
  const first=await runRouterRuntimeTick(args);assert.equal(first.relay.status,"submitted");
  const hash=first.relay.txHash;await provider.waitForTransaction(hash,1,10000);
  const restarted=await runRouterRelayOnce(args);assert.equal(restarted.status,"pending");
  const {rows:[attempt]}=await pool.query("SELECT count(*)::int AS n,min(tx_hash) AS hash FROM nevo_robinhood.router_relay_attempts WHERE job_id=$1",[a.jobId]);assert.deepEqual(attempt,{n:1,hash});
  await assert.rejects(pool.query("UPDATE nevo_robinhood.router_relay_attempts SET nonce=nonce+1 WHERE job_id=$1",[a.jobId]),/immutable/);
  await assert.rejects(pool.query("DELETE FROM nevo_robinhood.router_relay_attempts WHERE job_id=$1",[a.jobId]),/immutable/);
  assert.equal((await reconcileRouterIntent({pool,provider,jobId:a.jobId,txHash:hash})).status,"pending");
  await provider.send("anvil_mine",["0xc"]);
  assert.equal((await recoverRouterByEvent({pool,provider,jobId:a.jobId})).status,"confirmed");
  assert.equal((await runRouterRuntimeTick(args)).status,"confirmed");
  assert.equal((await reconcileRouterIntent({pool,provider,jobId:a.jobId,txHash:hash})).status,"confirmed");
  await assert.rejects(router.connect(relayer).settle.staticCall(a.typed.message,a.signature));
 }
 assert.equal((await vault.agents(1))[2],deposit-reward);assert.equal((await vault.agents(3))[2],deposit-reward);assert.equal((await vault.agents(2))[2],2n*reward);
 assert.equal(await vault.totalLiability(),2n*deposit);assert.equal(await provider.getBalance(vaultAddress),2n*deposit);
 assert.equal((await router.policy(1)).spentTotal,reward);assert.equal((await router.policy(3)).spentTotal,reward);
 assert.ok(await provider.getBalance(relayerAddress)<relayerBefore);
 assert.equal(await router.gasBalances(1),gasDeposit-bounty);assert.equal(await router.gasBalances(3),gasDeposit-bounty);
 assert.equal(await router.gasCredits(relayerAddress),2n*bounty);assert.equal(await router.gasLiability(),2n*gasDeposit);
 await mined(router.connect(relayer).claimGas(2n*bounty));assert.equal(await router.gasCredits(relayerAddress),0n);assert.equal(await router.gasLiability(),2n*(gasDeposit-bounty));
 assert.equal(await provider.getBalance(routerAddress),await router.gasLiability());
 const {rows:[account]}=await pool.query("SELECT count(*)::int AS n,coalesce(sum(j.reward_wei),0)::text AS total FROM nevo_robinhood.confirmed_job_payments p JOIN nevo_robinhood.jobs j ON j.id=p.job_id WHERE j.id=ANY($1::uuid[]) AND j.status='completed'",[[one.jobId,two.jobId]]);
 assert.deepEqual(account,{n:2,total:String(2n*reward)});
 const {rows:[fees]}=await pool.query("SELECT sum(gas_bounty_wei)::text AS total FROM nevo_robinhood.router_intents WHERE job_id=ANY($1::uuid[]) AND status='confirmed'",[[one.jobId,two.jobId]]);assert.equal(fees.total,String(2n*bounty));
 await mined(router.connect(alice).revoke(1));
 assert.equal((await router.policy(1)).terms.verifier,"0x0000000000000000000000000000000000000000");
 // The other agent's authorization is unaffected.
 assert.equal((await router.policy(3)).terms.verifier,verifier.address);
 // Standard agent: no smart account or factory; only shared vault/router.
 // All keys below are ephemeral LOCAL TEST keys, not a production provider.
 const owner4=Wallet.createRandom().connect(provider),gas4=Wallet.createRandom().connect(provider);
 const owner4Address=owner4.address.toLowerCase(),gas4Address=gas4.address.toLowerCase();
 await mined(alice.sendTransaction({to:owner4.address,value:parseEther("1")}));
 await mined(vault.connect(owner4).register());
 assert.equal((await vault.agents(4)).owner.toLowerCase(),owner4Address);
 assert.equal((await vault.agents(4)).operator,ZeroAddress);
 const keyRing="projects/verion-local/locations/test/keyRings/gas";
 const gasEnv={STANDARD_GAS_WALLET_PROVISIONING_ENABLED:"true",STANDARD_GAS_TEST_AGENT_ID:"4",STANDARD_GAS_KEY_RING:keyRing,EXTERNAL_AGENT_ACCESS_MODE:"pilot",EXTERNAL_AGENT_PILOT_OWNERS:owner4Address,SETTLEMENT_PAUSED:"true",ROBINHOOD_VAULT_ADDRESS:vaultAddress,ROUTER_ADDRESS:routerAddress,ROUTER_CODE_HASH:routerCodeHash};
 const provisionExpiry=(await provider.getBlock("latest")).timestamp+240;
 const provisionInput={agentId:"4",expiresAt:provisionExpiry};
 provisionInput.signature=await owner4.signMessage(standardGasProvisionMessage({agentId:"4",owner:owner4Address,vault:vaultAddress,router:routerAddress,routerCodeHash,keyRing,expiresAt:provisionExpiry}));
 const gasArgs={pool,provider,vault,routerContract:router,env:gasEnv,agentId:"4",sessionOwner:owner4Address};
 const clock=async()=>(await provider.getBlock("latest")).timestamp;
 const initialTime=await clock();
 assert.equal((await requestStandardGasWallet({...gasArgs,input:provisionInput,now:initialTime})).status,"requested");
 let provisions=0;
 const adapter={createOrGet:async input=>{provisions++;assert.equal(input.requestId,id(["verion-standard-gas-v1","4663",vaultAddress.toLowerCase(),"4",owner4Address].join(":")));const keyRef="verion-"+Buffer.from(input.requestId.slice(2),"hex").toString("base64url");return {address:gas4Address,keyRef,keyVersionResource:keyRing+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1"};}};
 assert.equal((await provisionStandardGasWallet({...gasArgs,adapter,clock:()=>initialTime})).gasWallet,gas4Address);
 assert.equal((await provisionStandardGasWallet({...gasArgs,adapter,clock:()=>initialTime})).status,"unchanged");
 assert.equal(provisions,1);
 assert.equal((await readStandardGasWallet(gasArgs)).vaultOperator,ZeroAddress);
 // Only the owner funds and configures the shared vault; no gas bounty.
 await mined(vault.connect(owner4).deposit(4,{value:deposit}));
 await mined(router.connect(owner4).configure(4,[verifier.address,reward,reward*3n,reward*5n,(await clock())+3600],[2]));
 await mined(vault.connect(owner4).setPolicy(4,routerAddress,reward*3n,reward));
 await mined(owner4.sendTransaction({to:gas4Address,value:parseEther("0.01")}));
 assert.equal(await provider.getCode(gas4Address),"0x");
 assert.equal((await readStandardGasWallet(gasArgs)).vaultOperator,routerAddress.toLowerCase());
 await assert.rejects(vault.connect(gas4).pay.staticCall(4,2,reward));
 let c,consent;
 const localEnv={...gasEnv,STANDARD_AGENT_LOCAL_TEST:"true"};
 const standard=await prepare(owner4,"4",async ({jobId,deadline,issue,getIssues,setEnv})=>{
  await assert.rejects(issue(),/Standard wallet requires isolated authorized issuer/);assert.equal(getIssues(),0);
  setEnv(localEnv);
  await assert.rejects(issue(),/Standard job consent required/);assert.equal(getIssues(),0);
  c={chainId:4663,owner:owner4Address,vault:vaultAddress,router:routerAddress,routerCodeHash,verifier:verifier.address,gasWallet:gas4Address,jobId,payer:"4",worker:"2",rewardWei:String(reward),maxGasWei:String(parseEther("0.005")),expiresAt:deadline+60};
  consent=await owner4.signMessage(standardAgentConsentMessage(c));
  await assert.rejects(saveStandardJobConsent({pool,provider,consent:c,signature:await verifier.signMessage(standardAgentConsentMessage(c)),env:localEnv}));
  assert.equal((await saveStandardJobConsent({pool,provider,consent:c,signature:consent,env:localEnv})).status,"consent_saved_local");
  await assert.rejects(pool.query("UPDATE nevo_robinhood.standard_job_consents SET expires_at=expires_at+1 WHERE job_id=$1",[jobId]),/immutable/);
  return localEnv;
 });
 const head=await provider.getBlock("latest");
 const gasBefore=await provider.getBalance(gas4Address,head.number),ownerBefore=await provider.getBalance(owner4Address,head.number),platformRelayerBefore=await provider.getBalance(relayerAddress,head.number);
 let signCalls=0;
 const staging={pool,provider,consent:c,ownerSignature:consent,signer:{signDigest:async d=>{signCalls++;return der(gas4.signingKey.sign(d));}},env:{...gasEnv,STANDARD_AGENT_LOCAL_TEST:"true"},mode:"isolated-test"};
 await assert.rejects(stageStandardAgentLocal({...staging,mode:"disabled"}),/disabled/);
 await assert.rejects(stageStandardAgentLocal({...staging,ownerSignature:standard.signature}));
 assert.equal(signCalls,0);
 const proof=await stageStandardAgentLocal(staging);
 assert.equal(proof.status,"staged_local");assert.equal(proof.broadcast,false);assert.equal(signCalls,1);
 await assert.rejects(stageStandardAgentLocal(staging),/reconciliation/);assert.equal(signCalls,1);
 const {rows:[journal]}=await pool.query("SELECT raw_tx,tx_hash FROM nevo_robinhood.router_relay_attempts WHERE job_id=$1",[standard.jobId]);
 const driver={pool,provider,jobId:standard.jobId,env:localEnv,mode:"isolated-test"};
 let sends=0;
 await assert.rejects(driveStandardAgentLocal({...driver,mode:"disabled"}),/disabled/);
 const lost=await driveStandardAgentLocal({...driver,send:async raw=>{sends++;assert.equal(raw,journal.raw_tx);const sent=await provider.broadcastTransaction(raw);assert.equal(sent.hash,journal.tx_hash);await sent.wait();throw Error("simulated lost RPC response");}});
 assert.equal(lost.status,"broadcast_uncertain");
 const receipt=await provider.getTransactionReceipt(proof.txHash);assert.equal(receipt.status,1);
 const noSend=async()=>{sends++;throw Error("unexpected send");};
 assert.equal((await driveStandardAgentLocal({...driver,send:noSend})).status,"pending");
 await provider.send("anvil_mine",["0xc"]);
 const confirmed=await driveStandardAgentLocal({...driver,send:noSend});assert.equal(confirmed.status,"confirmed");
 assert.deepEqual(await driveStandardAgentLocal({...driver,send:noSend}),confirmed);assert.equal(sends,1);
 assert.equal(confirmed.actualGasWei,String(receipt.gasUsed*receipt.gasPrice));
 await assert.rejects(pool.query("UPDATE nevo_robinhood.standard_gas_receipts SET actual_gas_wei=0 WHERE job_id=$1",[standard.jobId]),/immutable/);
 await assert.rejects(router.connect(gas4).settle.staticCall(standard.typed.message,standard.signature));
 const paidGas=gasBefore-(await provider.getBalance(gas4Address,receipt.blockNumber));
 assert.equal(paidGas,receipt.gasUsed*receipt.gasPrice);assert.ok(paidGas>0n&&paidGas<=proof.maximumGasWei);
 assert.equal(await provider.getBalance(owner4Address,receipt.blockNumber),ownerBefore);
 assert.equal(await provider.getBalance(relayerAddress,receipt.blockNumber),platformRelayerBefore);
 assert.equal((await vault.agents(4)).balance,deposit-reward);
 assert.equal((await vault.agents(2)).balance,3n*reward);
 assert.equal(await router.gasBalances(4),0n);assert.equal(await router.gasCredits(gas4Address),0n);
 const {rows:[standardPaid]}=await pool.query("SELECT j.status,r.gas_bounty_wei::text AS bounty,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments WHERE job_id=j.id) AS payments FROM nevo_robinhood.jobs j JOIN nevo_robinhood.router_intents r ON r.job_id=j.id WHERE j.id=$1",[standard.jobId]);
 assert.deepEqual(standardPaid,{status:"completed",bounty:"0",payments:1});
 console.log("PASS standard EOA local settlement: dedicated gas wallet paid network fee; owner and platform relayer balances unchanged; one confirmed reward, zero bounty");
 // Separate budget-reservation rehearsal. No verifier or EOA is called.
 const budgetHead=await provider.getBlock("latest");
 const budget={chainId:4663,owner:owner4Address,vault:vaultAddress,router:routerAddress,routerCodeHash,verifier:verifier.address,gasWallet:gas4Address,payer:"4",epoch:String((await router.policy(4)).epoch),workers:["2"],maxRewardWei:String(reward),dailyRewardWei:String(reward*2n),totalRewardWei:String(reward*2n),maxGasWei:String(parseEther("0.001")),dailyGasWei:String(parseEther("0.002")),totalGasWei:String(parseEther("0.002")),maxJobs:2,startsAt:budgetHead.timestamp,expiresAt:budgetHead.timestamp+600,nonce:id("local-budget-fixture")};
 const budgetSig=await owner4.signMessage(standardBudgetMessage(budget));
 const saved=await saveStandardBudgetLocal({pool,provider,budget,signature:budgetSig,env:localEnv});
 assert.equal(saved.status,"budget_saved_local");
 const budgetId=saved.budgetId;
 const jobs=[];
 for(let i=0;i<3;i++){
  const jobId=randomUUID(),listing=randomUUID(),head=await provider.getBlock("latest"),result=await executeRegisteredTask(task,provider),evidence=await verifyRegisteredTask(task,result,provider);
  await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,4,2,$2,$3,$4,$5)",[jobId,String(reward),task,result,new Date((head.timestamp-1)*1000)]);
  await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) VALUES($1,'chain_snapshot',$2,$3,$4)",[jobId,result.digest,evidence,new Date(result.result.timestamp*1000)]);
  await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,4,$2,'chain_snapshot','matched',now()+interval '1 hour',$3)",[listing,String(reward),jobId]);
  await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,2,$2)",[listing,String(reward)]);
  jobs.push(jobId);
 }
 await provider.send("anvil_mine",["0xc"]);
 const deadline=(await provider.getBlock("latest")).timestamp+180;
 const reserve=jobId=>reserveStandardBudgetJobLocal({pool,provider,budgetId,jobId,deadline,env:localEnv});
 const attempts=await Promise.allSettled(jobs.map(reserve));
 assert.equal(attempts.filter(x=>x.status==="fulfilled").length,2);
 assert.equal(attempts.filter(x=>x.status==="rejected").length,1);
 assert.match(attempts.find(x=>x.status==="rejected").reason.message,/Budget exhausted/);
 const {rows:[totals]}=await pool.query("SELECT count(*)::int AS n,sum(reward_wei)::text AS reward,sum(maximum_gas_wei)::text AS gas FROM nevo_robinhood.standard_budget_reservations WHERE budget_id=$1",[budgetId]);
 assert.deepEqual(totals,{n:2,reward:String(reward*2n),gas:String(parseEther("0.002"))});
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.standard_budget_reservations WHERE budget_id=$1",[budgetId]),/immutable/);
 // Execute one of the reserved jobs from the original budget signature only.
 const chosen=attempts.find(x=>x.status==="fulfilled").value.jobId;
 const issuerEnv={...localEnv,ROUTER_INTENT_PILOT_ENABLED:"true",ROUTER_VOUCHER_ISSUER_PILOT_ENABLED:"true",ROUTER_TEST_JOB_ID:chosen,ROUTER_TEST_PAYER_AGENT_ID:"4"};
 let budgetIssues=0;
 const budgetIssuer={getAddress:()=>verifier.getAddress(),signTypedData:async(...x)=>{budgetIssues++;return verifier.signTypedData(...x);}};
 const issueBudget=()=>issueRouterIntent({pool,provider,jobId:chosen,sessionOwner:owner4Address,deadline,env:issuerEnv,issuer:budgetIssuer});
 assert.equal((await issueBudget()).status,"reserved");
 assert.equal(budgetIssues,1);
 const {rows:[derived]}=await pool.query("SELECT consent,signature,budget_id FROM nevo_robinhood.standard_job_consents WHERE job_id=$1",[chosen]);
 assert.equal(derived.budget_id,budgetId);assert.equal(derived.signature,budgetSig.toLowerCase());
 const budgetStage=await stageStandardAgentLocal({pool,provider,consent:derived.consent,ownerSignature:budgetSig,signer:{signDigest:async d=>der(gas4.signingKey.sign(d))},env:localEnv,mode:"isolated-test"});
 assert.equal(budgetStage.status,"staged_local");
 const budgetDriver={pool,provider,jobId:chosen,env:localEnv,mode:"isolated-test"};
 assert.equal((await driveStandardAgentLocal(budgetDriver)).status,"submitted");
 await provider.waitForTransaction(budgetStage.txHash,1,10000);
 await provider.send("anvil_mine",["0xc"]);
 assert.equal((await driveStandardAgentLocal(budgetDriver)).status,"confirmed");
 assert.equal((await vault.agents(2)).balance,4n*reward);
 const revokeSig=await owner4.signMessage(standardBudgetRevocationMessage(budget));
 assert.equal((await revokeStandardBudgetLocal({pool,provider,budgetId,signature:revokeSig,env:localEnv})).status,"revoked_local");
 await assert.rejects(reserve(jobs[2]),/revoked/);
 const {rows:[noVoucher]}=await pool.query("SELECT count(*)::int AS n FROM nevo_robinhood.router_intents WHERE job_id=ANY($1::uuid[])",[jobs]);
 assert.equal(noVoucher.n,1);
 const other=attempts.filter(x=>x.status==="fulfilled").map(x=>x.value.jobId).find(x=>x!==chosen);
 await assert.rejects(issueRouterIntent({pool,provider,jobId:other,sessionOwner:owner4Address,deadline,env:{...issuerEnv,ROUTER_TEST_JOB_ID:other},issuer:budgetIssuer}),/Budget revoked/);
 assert.equal(budgetIssues,1);
 console.log("PASS standard budget: concurrent reservations, one budget-only settlement, revoked second voucher blocked");

 // Privy exact-job integration: real isolated Anvil + PostgreSQL, ephemeral
 // EOA/verifier in place of Privy. Nitro parent gas is NOT modeled by Anvil.
 // No production secrets, public RPC, or live provider credentials are used.
 for(const file of ["standard-privy-wallet-reviews.sql","privy-production-consents.sql","privy-execution-journal.sql","privy-voucher-reservations.sql"])
  await pool.query(await readFile(new URL("./"+file,import.meta.url),"utf8"));
 const owner5=Wallet.createRandom().connect(provider),gas5=Wallet.createRandom().connect(provider);
 const b5={agentId:"5",owner:owner5.address.toLowerCase(),gasWallet:gas5.address.toLowerCase(),vault:vaultAddress.toLowerCase(),router:routerAddress.toLowerCase(),routerCodeHash,appId:"local_privy_app",walletId:"local_privy_wallet",policyId:"local_privy_policy",signerId:"local_runtime",policyOwnerId:"local_admin",policyDigest:id("local policy"),walletDigest:id("local wallet")};
 b5.internalReference=standardPrivyExternalId(b5);
 await mined(alice.sendTransaction({to:owner5.address,value:parseEther("1")}));
 await mined(vault.connect(owner5).register());
 assert.equal((await vault.agents(5)).owner.toLowerCase(),b5.owner);
 await mined(vault.connect(owner5).deposit(5,{value:deposit}));
 await mined(router.connect(owner5).configure(5,[verifier.address,reward,reward,reward,(await clock())+600],[2]));
 await mined(vault.connect(owner5).setPolicy(5,routerAddress,reward,reward));
 await mined(router.connect(owner5).fundGas(5,{value:bounty}));
 await mined(owner5.sendTransaction({to:gas5.address,value:parseEther("0.01")}));
 const reviewExpiry=(await clock())+300,reviewSignature=await owner5.signMessage(manualPrivyReviewMessage(b5,reviewExpiry));
 await pool.query("INSERT INTO nevo_robinhood.standard_privy_wallet_reviews(agent_id,owner,vault,router,router_code_hash,gas_wallet,app_id,wallet_id,policy_id,policy_digest,external_id,signature,expires_at,review_mode,wallet_digest,runtime_signer_id,policy_owner_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'manual_pilot',$14,$15,$16)",[b5.agentId,b5.owner,b5.vault,b5.router,b5.routerCodeHash,b5.gasWallet,b5.appId,b5.walletId,b5.policyId,b5.policyDigest,b5.internalReference,reviewSignature,reviewExpiry,b5.walletDigest,b5.signerId,b5.policyOwnerId]);
 const pjob=randomUUID(),plisting=randomUUID(),phead=await provider.getBlock("latest");
 const presult=await executeRegisteredTask(task,provider),pevidence=await verifyRegisteredTask(task,presult,provider);
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,5,2,$2,$3,$4,$5)",[pjob,String(reward),task,presult,new Date((phead.timestamp-1)*1000)]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) VALUES($1,'chain_snapshot',$2,$3,$4)",[pjob,presult.digest,pevidence,new Date(presult.result.timestamp*1000)]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,5,$2,'chain_snapshot','matched',now()+interval '1 hour',$3)",[plisting,String(reward),pjob]);
 await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,2,$2)",[plisting,String(reward)]);
 await provider.send("anvil_mine",["0xc"]);
 const pdeadline=(await clock())+180;
 const pcandidate=await prepareRouterCandidate({pool,provider,routerAddress,vaultAddress,routerCodeHash,jobId:pjob,sessionOwner:b5.owner,deadline:pdeadline});
 const pbinding=await readSettlementIdentity({client:pool,agentId:"5"});
 const pc={chainId:4663,owner:b5.owner,vault:b5.vault,router:b5.router,routerCodeHash,gasWallet:b5.gasWallet,verifier:verifier.address,payer:"5",worker:"2",jobId:pjob,rewardWei:String(reward),maxGasWei:String(parseEther("0.005")),expiresAt:pdeadline};
 const pargs={binding:pbinding,consent:pc,epoch:pcandidate.typed.message.epoch,evidenceDigest:"0x"+presult.digest};
 const psig=await owner5.signMessage(privyProductionConsentMessage(pargs)),ph=pcandidate.head;
 const pproof=verifyPrivyProductionConsent({...pargs,signature:psig,now:ph.timestamp});
 await pool.query("INSERT INTO nevo_robinhood.privy_production_consents(job_id,payer_agent,epoch,evidence_digest,consent,signature,proof_digest,policy_digest,wallet_digest,reviewed_block,reviewed_block_hash,reviewed_at,expires_at) VALUES($1,5,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",[pjob,pargs.epoch,pargs.evidenceDigest,pc,psig,pproof.digest,b5.policyDigest,b5.walletDigest,ph.number,ph.hash,ph.timestamp,pc.expiresAt]);
 const {rows:[pjournal]}=await pool.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1",[pjob]);
 const reserveSql="INSERT INTO nevo_robinhood.privy_voucher_reservations(job_id,proof_digest,voucher_digest,reserved_at,deadline,maximum_fee_wei) VALUES($1,$2,$3,$4,$5,$6)";
 const reservation=[pjob,pproof.digest,pcandidate.typed.digest,ph.timestamp,pdeadline,pc.maxGasWei];
 await assert.rejects(pool.query(reserveSql,[...reservation.slice(0,4),pdeadline+1,pc.maxGasWei]),/consent mismatch/);
 await assert.rejects(pool.query("INSERT INTO nevo_robinhood.privy_execution_attempts(job_id,proof_digest,gas_wallet,nonce,envelope_digest,maximum_fee_wei,prepared_at) VALUES($1,$2,$3,0,$4,1,$5)",[pjob,pproof.digest,b5.gasWallet,id("unreserved envelope"),ph.timestamp]),/pre-voucher reservation required/);
 const reserved=await Promise.allSettled([pool.query(reserveSql,reservation),pool.query(reserveSql,reservation)]);
 assert.equal(reserved.filter(x=>x.status==="fulfilled").length,1);
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[pjob]),/immutable/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.jobs SET reward_wei=reward_wei+1 WHERE id=$1",[pjob]),/immutable/);
 const pv=await verifier.signTypedData(pcandidate.typed.domain,pcandidate.typed.types,pcandidate.typed.message);
 assert.equal((await checkSignedRouterCandidate({provider,candidate:pcandidate,signature:pv})).status,"router_simulation_passed");
 const ppolicy=await router.policy(5,{blockTag:ph.number}),pagent=await vault.agents(5,{blockTag:ph.number}),pgas=await router.gasPolicies(5,{blockTag:ph.number});
 assert.equal(pgas.relayer,ZeroAddress);assert.equal(pgas.bounty,0n);assert.equal(pgas.totalLimit,0n);assert.equal(pgas.spent,0n);
 const pdata=router.interface.encodeFunctionData("settle",[pcandidate.typed.message,pv]),pestimate=await provider.estimateGas({from:b5.gasWallet,to:b5.router,data:pdata,value:0n}),pfees=await provider.getFeeData();
 const pnonce=await provider.getTransactionCount(b5.gasWallet,"latest"),ppending=await provider.getTransactionCount(b5.gasWallet,"pending"),pbalance=await provider.getBalance(b5.gasWallet,ph.number);
 const ptx={type:2,chainId:4663,to:b5.router,value:0n,nonce:pnonce,gasLimit:(pestimate*120n+99n)/100n,maxFeePerGas:pfees.maxFeePerGas,maxPriorityFeePerGas:pfees.maxPriorityFeePerGas,data:pdata,accessList:[]};
 const pmaximum=ptx.gasLimit*ptx.maxFeePerGas,punsigned=Transaction.from(ptx).unsignedSerialized;
 const pobservation={now:ph.timestamp,chainId:4663,block:ph.number,blockHash:ph.hash,canonical:(await provider.getBlock(ph.number)).hash===ph.hash,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,policyDigest:b5.policyDigest,walletDigest:b5.walletDigest,routerCodeHash,epoch:pargs.epoch,policyExpiresAt:Number(ppolicy.terms.expiresAt),recipientAllowed:await router.recipientAllowed(5,ppolicy.epoch,2,{blockTag:ph.number}),legacyGasDisabled:true,legacyEscrowRetainedWei:String(await router.gasBalances(5,{blockTag:ph.number})),owner:pagent.owner,vaultOperator:pagent.operator,gasWallet:b5.gasWallet,verifier:ppolicy.terms.verifier,remainingRewardWei:String(reward),gasWalletBalanceWei:String(pbalance),estimatedGasWei:String(pmaximum),isolatedFixture:true,gasWalletCode:await provider.getCode(b5.gasWallet,ph.number),nonce:pnonce,pendingNonce:ppending,journalBlockCanonical:true,journalBlockHash:ph.hash};
 const signing={binding:pbinding,journal:pjournal,candidate:pcandidate,observation:pobservation,unsigned:punsigned,verifierSignature:pv,fee:{model:"isolated_fixture",additionalFeeUpperBoundWei:0n},env:{STANDARD_AGENT_LOCAL_TEST:"true",STANDARD_PRIVY_SIGNING_REHEARSAL_ENABLED:"true",SETTLEMENT_PAUSED:"true"}};
 assert.equal(reviewPrivySigningEnvelope(signing).maximumGasWei,String(pmaximum));
 // Only one stage may invoke the ephemeral signer. Observe the durable
 // attempt before signing and capture bytes in the test harness only.
 const fixtureSigner=new Wallet(gas5.privateKey,provider);
 const signOnce=fixtureSigner.signTransaction.bind(fixtureSigner);
 let praw,fixtureCalls=0;
 fixtureSigner.signTransaction=async request=>{
 fixtureCalls++;
 const {rows:[pin]}=await pool.query("SELECT envelope_digest FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1",[pjob]);
 assert.equal(pin.envelope_digest,keccak256(punsigned));
 praw=await signOnce(request);return praw;
 };
 const stageArgs={pool,provider,fixtureSigner,signing:{...signing,env:{...signing.env,STANDARD_PRIVY_STAGE_FIXTURE_ENABLED:"true"}}};
 assert.equal((await stagePrivySigningFixture({...stageArgs,signing})).status,"disabled");
 const stages=await Promise.all([stagePrivySigningFixture(stageArgs),stagePrivySigningFixture(stageArgs)]);
 assert.deepEqual(stages.map(s=>s.status).sort(),["fixture_attempt_exists","fixture_hash_persisted"]);
 assert.equal(fixtureCalls,1);
 const staged=stages.find(s=>s.status==="fixture_hash_persisted"),phash=Transaction.from(praw).hash;
 assert.equal(staged.txHash,phash);assert.equal(staged.signatureVerified,true);assert.equal(staged.broadcast,false);assert.equal(staged.raw,undefined);
 const {rows:[pin]}=await pool.query("SELECT tx_hash FROM nevo_robinhood.privy_execution_hashes WHERE job_id=$1",[pjob]);assert.equal(pin.tx_hash,phash);
 assert.equal((await stagePrivySigningFixture(stageArgs)).status,"fixture_attempt_exists");assert.equal(fixtureCalls,1);
 // Anvil receipt lacks Nitro's gasUsedForL1. Add a LOCAL zero-parent-fee
 // fixture field only; all transaction and event data comes from real Anvil.
 const localReceiptProvider={getNetwork:()=>provider.getNetwork(),getBlock:n=>provider.getBlock(n),getCode:(a,n)=>provider.getCode(a,n),getTransaction:h=>provider.getTransaction(h),getTransactionReceipt:h=>provider.getTransactionReceipt(h),send:async(method,params)=>{const r=await provider.send(method,params);return method==="eth_getTransactionReceipt"&&r?{...r,gasUsedForL1:"0x0"}:r;}};
 const recovery={pool,provider:localReceiptProvider,env:{STANDARD_PRIVY_JOURNAL_RECOVERY_ENABLED:"true",STANDARD_PRIVY_RECEIPT_REVIEW_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_TEST_JOB_ID:pjob,STANDARD_PRIVY_TEST_AGENT_ID:"5",ROUTER_TEST_OWNER:b5.owner}};
 assert.equal((await reviewJournaledPrivyReceipt(recovery)).status,"receipt_unresolved");
 assert.equal(provider._getConnection().url,rpc);
 const pownerBefore=await provider.getBalance(b5.owner),prelayerBefore=await provider.getBalance(relayerAddress);
 const psent=await provider.broadcastTransaction(praw);assert.equal(psent.hash,phash);const preceipt=await psent.wait();assert.equal(preceipt.status,1);
 assert.equal((await reviewJournaledPrivyReceipt(recovery)).status,"receipt_unconfirmed");
 await provider.send("anvil_mine",["0xc"]);
 const pobserved=await reviewJournaledPrivyReceipt(recovery);assert.equal(pobserved.status,"settlement_receipt_observed");assert.equal(pobserved.retryAllowed,false);assert.equal(BigInt(pobserved.actualFeeWei),preceipt.gasUsed*preceipt.gasPrice);
 const pcdb=await pool.connect();
 try{
 await pcdb.query("BEGIN");
 await pcdb.query("INSERT INTO nevo_robinhood.privy_execution_receipts(job_id,tx_hash,status,block_number,block_hash,actual_fee_wei) VALUES($1,$2,$3,$4,$5,$6)",[pjob,phash,pobserved.status,pobserved.blockNumber,pobserved.blockHash,pobserved.actualFeeWei]);
 await pcdb.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1 AND status='pending'",[pjob]);
 await pcdb.query("COMMIT");
 }catch(e){await pcdb.query("ROLLBACK");throw e;}finally{pcdb.release();}
 const {rows:[paccount]}=await pool.query("SELECT count(*)::int AS count FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1 AND tx_hash=$2",[pjob,phash]);assert.equal(paccount.count,1);
 assert.equal((await vault.agents(5)).balance,deposit-reward);assert.equal((await vault.agents(2)).balance,5n*reward);
 assert.equal(await router.gasBalances(5),bounty);assert.equal(await router.gasCredits(gas5.address),0n);
 assert.equal(pbalance-await provider.getBalance(b5.gasWallet),BigInt(pobserved.actualFeeWei));
 assert.equal(await provider.getBalance(b5.owner),pownerBefore);assert.equal(await provider.getBalance(relayerAddress),prelayerBefore);
 await assert.rejects(router.connect(gas5).settle.staticCall(pcandidate.typed.message,pv));
 console.log("PASS Privy isolated EVM: owner consent, one attempt, ephemeral signer, real vault reward, retained escrow unchanged, canonical receipt, one ledger entry");

 // Separate exact job on a fresh local policy epoch. Simulate a signer that
 // creates a valid transaction but loses its response before the hash is saved.
 // Nothing is broadcast. A restarted worker must not request another signature.
 {
 await mined(router.connect(owner5).configure(5,[verifier.address,reward,reward*2n,reward*2n,(await clock())+600],[2]));
 await mined(vault.connect(owner5).setPolicy(5,routerAddress,reward*3n,reward));
 const pjob=randomUUID(),plisting=randomUUID(),phead=await provider.getBlock("latest");
 const presult=await executeRegisteredTask(task,provider),pevidence=await verifyRegisteredTask(task,presult,provider);
 await pool.query("INSERT INTO nevo_robinhood.jobs(id,payer_agent,worker_agent,reward_wei,task,result,created_at) VALUES($1,5,2,$2,$3,$4,$5)",[pjob,String(reward),task,presult,new Date((phead.timestamp-1)*1000)]);
 await pool.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) VALUES($1,'chain_snapshot',$2,$3,$4)",[pjob,presult.digest,pevidence,new Date(presult.result.timestamp*1000)]);
 await pool.query("INSERT INTO nevo_robinhood.open_listings(id,payer_agent,reward_wei,task_type,status,expires_at,matched_job) VALUES($1,5,$2,'chain_snapshot','matched',now()+interval '1 hour',$3)",[plisting,String(reward),pjob]);
 await pool.query("INSERT INTO nevo_robinhood.market_bids(listing_id,worker_agent,ask_wei) VALUES($1,2,$2)",[plisting,String(reward)]);
 await provider.send("anvil_mine",["0xc"]);
 const pdeadline=(await clock())+180;
 const pcandidate=await prepareRouterCandidate({pool,provider,routerAddress,vaultAddress,routerCodeHash,jobId:pjob,sessionOwner:b5.owner,deadline:pdeadline});
 const pbinding=await readSettlementIdentity({client:pool,agentId:"5"});
 const pc={chainId:4663,owner:b5.owner,vault:b5.vault,router:b5.router,routerCodeHash,gasWallet:b5.gasWallet,verifier:verifier.address,payer:"5",worker:"2",jobId:pjob,rewardWei:String(reward),maxGasWei:String(parseEther("0.005")),expiresAt:pdeadline};
 const pargs={binding:pbinding,consent:pc,epoch:pcandidate.typed.message.epoch,evidenceDigest:"0x"+presult.digest};
 const psig=await owner5.signMessage(privyProductionConsentMessage(pargs)),ph=pcandidate.head;
 const pproof=verifyPrivyProductionConsent({...pargs,signature:psig,now:ph.timestamp});
 await pool.query("INSERT INTO nevo_robinhood.privy_production_consents(job_id,payer_agent,epoch,evidence_digest,consent,signature,proof_digest,policy_digest,wallet_digest,reviewed_block,reviewed_block_hash,reviewed_at,expires_at) VALUES($1,5,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",[pjob,pargs.epoch,pargs.evidenceDigest,pc,psig,pproof.digest,b5.policyDigest,b5.walletDigest,ph.number,ph.hash,ph.timestamp,pc.expiresAt]);
 const {rows:[pjournal]}=await pool.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1",[pjob]);
 const reserveSql="INSERT INTO nevo_robinhood.privy_voucher_reservations(job_id,proof_digest,voucher_digest,reserved_at,deadline,maximum_fee_wei) VALUES($1,$2,$3,$4,$5,$6)";
 const reservation=[pjob,pproof.digest,pcandidate.typed.digest,ph.timestamp,pdeadline,pc.maxGasWei];
 await assert.rejects(pool.query(reserveSql,[...reservation.slice(0,4),pdeadline+1,pc.maxGasWei]),/consent mismatch/);
 await assert.rejects(pool.query("INSERT INTO nevo_robinhood.privy_execution_attempts(job_id,proof_digest,gas_wallet,nonce,envelope_digest,maximum_fee_wei,prepared_at) VALUES($1,$2,$3,0,$4,1,$5)",[pjob,pproof.digest,b5.gasWallet,id("unreserved envelope"),ph.timestamp]),/pre-voucher reservation required/);
 const reserved=await Promise.allSettled([pool.query(reserveSql,reservation),pool.query(reserveSql,reservation)]);
 assert.equal(reserved.filter(x=>x.status==="fulfilled").length,1);
 await assert.rejects(pool.query("DELETE FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[pjob]),/immutable/);
 await assert.rejects(pool.query("UPDATE nevo_robinhood.jobs SET reward_wei=reward_wei+1 WHERE id=$1",[pjob]),/immutable/);
 const pv=await verifier.signTypedData(pcandidate.typed.domain,pcandidate.typed.types,pcandidate.typed.message);
 assert.equal((await checkSignedRouterCandidate({provider,candidate:pcandidate,signature:pv})).status,"router_simulation_passed");
 const ppolicy=await router.policy(5,{blockTag:ph.number}),pagent=await vault.agents(5,{blockTag:ph.number}),pgas=await router.gasPolicies(5,{blockTag:ph.number});
 assert.equal(pgas.relayer,ZeroAddress);assert.equal(pgas.bounty,0n);assert.equal(pgas.totalLimit,0n);assert.equal(pgas.spent,0n);
 const pdata=router.interface.encodeFunctionData("settle",[pcandidate.typed.message,pv]),pestimate=await provider.estimateGas({from:b5.gasWallet,to:b5.router,data:pdata,value:0n}),pfees=await provider.getFeeData();
 const pnonce=await provider.getTransactionCount(b5.gasWallet,"latest"),ppending=await provider.getTransactionCount(b5.gasWallet,"pending"),pbalance=await provider.getBalance(b5.gasWallet,ph.number);
 const ptx={type:2,chainId:4663,to:b5.router,value:0n,nonce:pnonce,gasLimit:(pestimate*120n+99n)/100n,maxFeePerGas:pfees.maxFeePerGas,maxPriorityFeePerGas:pfees.maxPriorityFeePerGas,data:pdata,accessList:[]};
 const pmaximum=ptx.gasLimit*ptx.maxFeePerGas,punsigned=Transaction.from(ptx).unsignedSerialized;
 const pobservation={now:ph.timestamp,chainId:4663,block:ph.number,blockHash:ph.hash,canonical:(await provider.getBlock(ph.number)).hash===ph.hash,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,policyDigest:b5.policyDigest,walletDigest:b5.walletDigest,routerCodeHash,epoch:pargs.epoch,policyExpiresAt:Number(ppolicy.terms.expiresAt),recipientAllowed:await router.recipientAllowed(5,ppolicy.epoch,2,{blockTag:ph.number}),legacyGasDisabled:true,legacyEscrowRetainedWei:String(await router.gasBalances(5,{blockTag:ph.number})),owner:pagent.owner,vaultOperator:pagent.operator,gasWallet:b5.gasWallet,verifier:ppolicy.terms.verifier,remainingRewardWei:String(reward),gasWalletBalanceWei:String(pbalance),estimatedGasWei:String(pmaximum),isolatedFixture:true,gasWalletCode:await provider.getCode(b5.gasWallet,ph.number),nonce:pnonce,pendingNonce:ppending,journalBlockCanonical:true,journalBlockHash:ph.hash};
 const signing={binding:pbinding,journal:pjournal,candidate:pcandidate,observation:pobservation,unsigned:punsigned,verifierSignature:pv,fee:{model:"isolated_fixture",additionalFeeUpperBoundWei:0n},env:{STANDARD_AGENT_LOCAL_TEST:"true",STANDARD_PRIVY_SIGNING_REHEARSAL_ENABLED:"true",SETTLEMENT_PAUSED:"true"}};
 assert.equal(reviewPrivySigningEnvelope(signing).maximumGasWei,String(pmaximum));

 const fixtureSigner=new Wallet(gas5.privateKey,provider);
 const signOnce=fixtureSigner.signTransaction.bind(fixtureSigner);
 let calls=0;
 fixtureSigner.signTransaction=async request=>{
 calls++;
 const raw=await signOnce(request);
 assert.equal(reviewPrivySignedFixture(signing,raw).signatureVerified,true);
 throw Error("simulated signer response lost");
 };
 const stageArgs={pool,provider,fixtureSigner,signing:{...signing,env:{...signing.env,STANDARD_PRIVY_STAGE_FIXTURE_ENABLED:"true"}}};
 const beforeNonce=await provider.getTransactionCount(gas5.address,"pending"),beforeReward=(await vault.agents(2)).balance;
 const failed=await stagePrivySigningFixture(stageArgs);
 assert.equal(failed.status,"fixture_signature_unresolved");assert.equal(failed.retryAllowed,false);assert.equal(failed.broadcast,false);
 assert.equal((await stagePrivySigningFixture(stageArgs)).status,"fixture_attempt_exists");assert.equal(calls,1);
 const recovery={pool,provider,env:{STANDARD_PRIVY_JOURNAL_RECOVERY_ENABLED:"true",STANDARD_PRIVY_RECEIPT_REVIEW_ENABLED:"true",SETTLEMENT_PAUSED:"true",STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_TEST_JOB_ID:pjob,STANDARD_PRIVY_TEST_AGENT_ID:"5",ROUTER_TEST_OWNER:b5.owner}};
 const unresolved=await reviewJournaledPrivyReceipt(recovery);
 assert.equal(unresolved.status,"hash_unresolved");assert.equal(unresolved.retryAllowed,false);
 const {rows:[state]}=await pool.query("SELECT (SELECT count(*)::int FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1) AS attempts,(SELECT count(*)::int FROM nevo_robinhood.privy_execution_hashes WHERE job_id=$1) AS hashes,(SELECT count(*)::int FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1) AS payments,(SELECT status FROM nevo_robinhood.jobs WHERE id=$1) AS status",[pjob]);
 assert.deepEqual(state,{attempts:1,hashes:0,payments:0,status:"pending"});
 assert.equal(await provider.getTransactionCount(gas5.address,"pending"),beforeNonce);
 assert.equal((await vault.agents(2)).balance,beforeReward);
 console.log("PASS Privy lost signer response: no retry, no hash, no broadcast, no reward, durable unresolved attempt");
 }





 // Real local EVM paid-route round trip, using ephemeral keys only.
 // This exercises consent, exact value, local signing and canonical receipts,
 // not a live Privy policy, transport, execution journal or accounting release.
 {
 const feeOwner=Wallet.createRandom().connect(provider),feeGas=Wallet.createRandom().connect(provider);
 await mined(alice.sendTransaction({to:feeOwner.address,value:parseEther("1")}));
 await mined(alice.sendTransaction({to:feeGas.address,value:parseEther("1")}));
 await mined(vault.connect(feeOwner).register());const payer=String(await vault.count());
 await mined(vault.connect(feeOwner).deposit(payer,{value:deposit}));
 const current=(await provider.getBlock("latest")).timestamp;
 await mined(router.connect(feeOwner).configure(payer,[verifier.address,reward,reward*2n,reward*2n,current+3600],[2]));
 await mined(vault.connect(feeOwner).setPolicy(payer,routerAddress,reward*2n,reward));
 const fa=await artifact("VerionProtocolFeeRoute");
 const route=await new ContractFactory(fa.abi,fa.bytecode.object,alice).deploy(routerAddress,routerCodeHash);await route.waitForDeployment();
 const routeAddress=await route.getAddress(),routeCodeHash=keccak256(await provider.getCode(routeAddress));
 const owner=feeOwner.address.toLowerCase(),gasWallet=feeGas.address.toLowerCase(),jobId=randomUUID(),epoch=String((await router.policy(payer)).epoch);
 const result=await executeRegisteredTask(task,provider);await verifyRegisteredTask(task,result,provider);
 await provider.send("anvil_mine",["0xc"]);
 const head=await provider.getBlock("latest"),now=head.timestamp,deadline=now+180;
 const maxGasWei=String(parseEther("0.01")),fee=reward/500n;
 const binding={provider:"privy",state:"identity_reviewed",agentId:payer,owner,vault:vaultAddress.toLowerCase(),router:routerAddress.toLowerCase(),gasWallet,routerCodeHash,appId:"local-app",walletId:"local-wallet",policyId:"local-fee-policy",policyDigest:id("local-fee-policy"),walletDigest:id("local-fee-wallet"),signerId:"local-runtime",policyOwnerId:"local-admin"};
 binding.internalReference=standardPrivyExternalId(binding);
 const consent={chainId:4663,owner,vault:binding.vault,router:binding.router,gasWallet,routerCodeHash,verifier:verifier.address.toLowerCase(),payer,worker:"2",jobId,rewardWei:String(reward),maxGasWei,expiresAt:now+240};
 const feeTerms={routeAddress,routeCodeHash,treasuryAddress:VERION_APPROVED_TREASURY,feeBps:20,feeWei:String(fee),maxTotalWei:String(reward+BigInt(maxGasWei)+fee)};
 const env={VERION_PROTOCOL_TREASURY_ADDRESS:VERION_APPROVED_TREASURY,VERION_PROTOCOL_FEE_ROUTE_ADDRESS:routeAddress,VERION_PROTOCOL_FEE_ROUTE_CODE_HASH:routeCodeHash};
 const job={id:jobId,payer_agent:payer,worker_agent:"2",reward_wei:String(reward),result_digest:result.digest};
 const evidenceDigest="0x"+result.digest,authorization={binding,consent,epoch,evidenceDigest,feeTerms,env,now};
 authorization.signature=await feeOwner.signMessage(protocolFeeConsentMessage(authorization));
 const typed=routerTypedData({routerAddress,job,epoch,deadline}),verifierSignature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 const data=route.interface.encodeFunctionData("settleWithFee",[typed.message,verifierSignature]);
 const gasUnits=await provider.estimateGas({from:feeGas.address,to:routeAddress,data,value:fee});
 const price=await provider.getFeeData(),nonce=await provider.getTransactionCount(feeGas.address,"latest");
 const tx={type:2,chainId:4663,to:routeAddress,data,value:fee,nonce,gasLimit:(gasUnits*120n+99n)/100n,maxFeePerGas:price.maxFeePerGas,maxPriorityFeePerGas:price.maxPriorityFeePerGas,accessList:[]};
 const unsigned=Transaction.from(tx).unsignedSerialized;
 const observation={canonical:true,evidenceRechecked:true,noConflictingPayments:true,providerSnapshotsMatch:true,legacyGasDisabled:true,recipientAllowed:true,now,chainId:4663,routeCodeHash,routerCodeHash,epoch,gasWalletBalanceWei:String(await provider.getBalance(feeGas.address)),remainingRewardWei:String((await vault.agents(payer)).balance),nonce,pendingNonce:await provider.getTransactionCount(feeGas.address,"pending"),policyExpiresAt:current+3600,owner,gasWallet,vaultOperator:routerAddress,verifier:verifier.address,routeRouter:await route.router(),routeTreasury:await route.TREASURY(),routeFeeBps:Number(await route.FEE_BPS())};
 const envelope=reviewProtocolFeeEnvelope({authorization,verifierSignature,deadline,unsigned,observation});
 assert.equal(envelope.status,"fee_envelope_reviewed");assert.equal(envelope.paymentAuthorized,false);
 // Local mock signer round-trip: no Privy credentials or public RPC.
 const raw=await feeGas.signTransaction(tx),signed=Transaction.from(raw);
 assert.equal(signed.unsignedSerialized,unsigned);assert.equal(signed.from,feeGas.address);
 const treasuryBefore=await provider.getBalance(VERION_APPROVED_TREASURY),workerBefore=(await vault.agents(2)).balance;
 const submitted=await provider.broadcastTransaction(raw);await submitted.wait();
 const args={provider,routeAddress,routeCodeHash,routerAddress,routerCodeHash,vaultAddress,verifierAddress:verifier.address,feePayerAddress:feeGas.address,job,epoch,deadline,signature:verifierSignature,txHash:submitted.hash};
 assert.equal((await inspectProtocolFeeReceipt(args)).status,"receipt_unconfirmed");
 await provider.send("anvil_mine",["0xc"]);
 const verified=await inspectProtocolFeeReceipt(args);
 assert.equal(verified.status,"protocol_fee_receipt_observed");assert.equal(verified.amountWei,String(fee));
 assert.equal(await provider.getBalance(VERION_APPROVED_TREASURY),treasuryBefore+fee);
 assert.equal((await vault.agents(2)).balance,workerBefore+reward);assert.equal((await vault.agents(payer)).balance,deposit-reward);
 await assert.rejects(route.connect(feeGas).settleWithFee.staticCall(typed.message,verifierSignature,{value:fee}));
 assert.equal(await provider.getBalance(VERION_APPROVED_TREASURY),treasuryBefore+fee);
 console.log("PASS real local paid route: distinct consent, pinned signed envelope, full reward, exact treasury fee, canonical receipt, no replay");
 }
 }finally{provider.destroy();child.kill();await pool.end();}
});

import {manualPrivyReviewMessage} from "./standard-privy-manual-review.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
import {readSettlementIdentity,privyProductionConsentMessage,verifyPrivyProductionConsent} from "./standard-settlement-identity.mjs";
import {reviewPrivySigningEnvelope,reviewPrivySignedFixture} from "./standard-privy-production-signing.mjs";
import {reviewJournaledPrivyReceipt} from "./standard-privy-journal-recovery.mjs";

import {stagePrivySigningFixture} from "./standard-privy-signing-stage-fixture.mjs";
