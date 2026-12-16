import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {JsonRpcProvider,ContractFactory,Wallet,keccak256,parseEther,Transaction,toBeHex,id,ZeroAddress} from "ethers";
import pg from "pg";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {executeRegisteredTask,verifyRegisteredTask} from "./capability-registry.mjs";
import {routerTypedData,previewRouterSettlement} from "./router-settlement.mjs";
import {issueRouterIntent,reconcileRouterIntent,recoverRouterByEvent} from "./router-intent.mjs";
import {runRouterRuntimeTick,runRouterRelayOnce} from "./router-runtime-pilot.mjs";
import {standardGasProvisionMessage,requestStandardGasWallet,provisionStandardGasWallet,readStandardGasWallet} from "./standard-gas-wallet.mjs";
import {standardAgentConsentMessage,standardAgentSigningDigest,assembleStandardAgentSignature} from "./standard-agent-signing.mjs";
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
 async function prepare(signer,payer){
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
  const issue=()=>issueRouterIntent({pool,provider,jobId,sessionOwner:owner,deadline,env,issuer});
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
 const standard=await prepare(owner4,"4");
 const head=await provider.getBlock("latest"),policy=await router.policy(4),vaultAgent=await vault.agents(4),gasPolicy=await router.gasPolicies(4);
 const c={chainId:4663,owner:owner4Address,vault:vaultAddress,router:routerAddress,routerCodeHash,verifier:verifier.address,gasWallet:gas4Address,jobId:standard.jobId,payer:"4",worker:"2",rewardWei:String(reward),maxGasWei:String(parseEther("0.005")),expiresAt:head.timestamp+300};
 const consent=await owner4.signMessage(standardAgentConsentMessage(c));
 const data=router.interface.encodeFunctionData("settle",[standard.typed.message,standard.signature]);
 const gas=await provider.estimateGas({from:gas4Address,to:routerAddress,data,value:0n}),fee=await provider.getFeeData();
 const nonce=await provider.getTransactionCount(gas4Address,"latest");
 const req={type:2,chainId:4663,to:routerAddress,value:0n,data,nonce,gasLimit:(gas*120n+99n)/100n,maxFeePerGas:fee.maxFeePerGas,maxPriorityFeePerGas:fee.maxPriorityFeePerGas,accessList:[]};
 const gasBefore=await provider.getBalance(gas4Address,head.number),ownerBefore=await provider.getBalance(owner4Address,head.number),platformRelayerBefore=await provider.getBalance(relayerAddress,head.number);
 // Local Anvil has no separate rollup L1 data fee. This zero bound is NOT
 // a mainnet fee assumption. Production observation loading is not exercised.
 const args={unsigned:Transaction.from(req).unsignedSerialized,consent:c,ownerSignature:consent,typed:standard.typed,verifierSignature:standard.signature,observed:{chainId:4663,now:head.timestamp,reviewedCode:true,signerBindingVerified:true,gasWalletCode:await provider.getCode(gas4Address),unresolvedOtherPayments:0,jobReserved:true,legacyBroadcastDisabled:true,owner:vaultAgent.owner,router:routerAddress,vault:await router.vault(),vaultOperator:vaultAgent.operator,verifier:policy.terms.verifier,gasWallet:gas4Address,routerCodeHash,gasBountyWei:gasPolicy.bounty,epoch:policy.epoch,voucherDigest:await router.checkVoucher(standard.typed.message,standard.signature),nonce,pendingNonce:await provider.getTransactionCount(gas4Address,"pending"),additionalFeeUpperBoundWei:0n,gasWalletBalanceWei:gasBefore}};
 const digest=standardAgentSigningDigest(args).digest;
 const proof=assembleStandardAgentSignature(args,der(gas4.signingKey.sign(digest)));
 assert.equal(proof.raw,await gas4.signTransaction(req));
 // Fixture persists exact signed bytes in the existing immutable journal
 // before local send. This is not a production staging worker.
 await pool.query("INSERT INTO nevo_robinhood.router_relay_attempts(job_id,relayer,nonce,tx_hash,raw_tx) VALUES($1,$2,$3,$4,$5)",[standard.jobId,gas4Address,nonce,proof.hash,proof.raw.toLowerCase()]);
 const {rows:[journal]}=await pool.query("SELECT raw_tx,tx_hash FROM nevo_robinhood.router_relay_attempts WHERE job_id=$1",[standard.jobId]);
 const sent=await provider.broadcastTransaction(journal.raw_tx);assert.equal(sent.hash,journal.tx_hash);
 const receipt=await sent.wait();assert.equal(receipt.status,1);
 assert.equal((await reconcileRouterIntent({pool,provider,jobId:standard.jobId,txHash:proof.hash})).status,"pending");
 await provider.send("anvil_mine",["0xc"]);
 assert.equal((await recoverRouterByEvent({pool,provider,jobId:standard.jobId})).status,"confirmed");
 assert.equal((await reconcileRouterIntent({pool,provider,jobId:standard.jobId,txHash:proof.hash})).status,"confirmed");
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

 }finally{provider.destroy();child.kill();await pool.end();}
});
