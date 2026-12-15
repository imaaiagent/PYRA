import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {JsonRpcProvider,ContractFactory,Wallet,keccak256,parseEther} from "ethers";
import pg from "pg";
import {initializeRobinhoodSchema} from "./robinhood-schema.mjs";
import {executeRegisteredTask,verifyRegisteredTask} from "./capability-registry.mjs";
import {routerTypedData,previewRouterSettlement} from "./router-settlement.mjs";
import {issueRouterIntent,reconcileRouterIntent,recoverRouterByEvent} from "./router-intent.mjs";
import {runRouterRuntimeTick,runRouterRelayOnce} from "./router-runtime-pilot.mjs";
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
 }finally{provider.destroy();child.kill();await pool.end();}
});
