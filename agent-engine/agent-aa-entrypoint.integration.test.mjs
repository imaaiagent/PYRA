import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawn} from "node:child_process";
import {JsonRpcProvider,Wallet,Contract,ContractFactory,parseEther,zeroPadValue,toBeHex,toQuantity,keccak256 as hashCode} from "ethers";
import {ENTRYPOINT_V08} from "./agent-aa-preflight.mjs";
import {driveAgentAttempt} from "./agent-aa-journal.mjs";
import {packSelfFundedOperation,inspectOperationEvents} from "./agent-aa-bundler.mjs";
const artifact=(path)=>JSON.parse(readFileSync(new URL(path,import.meta.url)));
const pack=(a,b)=>zeroPadValue(toBeHex((a<<128n)|b),32);
const forkMode=process.env.VERION_AA_FORK_TEST==="true";
const mirrorMode=process.env.VERION_AA_MIRROR_TEST==="true";
assert.ok(!(forkMode&&mirrorMode));
const forkUrl="https://rpc.mainnet.chain.robinhood.com";
const entryPointHash="0xa4b1c865a4a45b99ebaaf4bd06e0036ad489eb521786f59765e4e6a3c0524b03";
test(forkMode?"Robinhood mainnet fork: canonical EntryPoint and self-funded settlement":mirrorMode?"Robinhood runtime mirror (fresh local state): self-funded settlement":"upstream v0.8 EntryPoint executes owner operation and charges agent prefund", {timeout:forkMode?240000:90000},async(t)=>{
 // Only the local Anvil provider below ever receives signing/broadcast requests.
 const args=["--host","127.0.0.1","--port","18547","--chain-id","4663","--silent"];
 if(forkMode)args.push("--fork-url",forkUrl,"--fork-block-number","139133011");
 const child=spawn("anvil",args,{stdio:"ignore"});
 const watchdog=setTimeout(()=>child.kill("SIGKILL"),forkMode?220000:75000);
 t.after(()=>{clearTimeout(watchdog);child.kill("SIGKILL");});
 const p=new JsonRpcProvider("http://127.0.0.1:18547",4663,{cacheTimeout:-1,batchMaxCount:1});
 try{
  let ready=false;
  for(let i=0;i<(forkMode?120:40);i++){try{await p.send("eth_chainId",[]);ready=true;break;}catch{await new Promise(r=>setTimeout(r,250));}}
  assert.ok(ready,"local chain unavailable");
  // Use a fresh, non-impersonated beneficiary rather than an Anvil pre-funded signer.
  const deployer=await p.getSigner(0),beneficiary=Wallet.createRandom(),owner=Wallet.createRandom();
  const epArtifact=artifact("./node_modules/@account-abstraction/contracts/artifacts/EntryPoint.json");
  const local=artifact("../contracts/out/VerionAgentAccount.sol/VerionAgentAccountFactory.json");
  const accountArtifact=artifact("../contracts/out/VerionAgentAccount.sol/VerionAgentAccount.json");
  let ep;
  if(mirrorMode){
   const response=await fetch(forkUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_getCode",params:[ENTRYPOINT_V08,"latest"]}),signal:AbortSignal.timeout(15000)});
   const code=(await response.json()).result;
   assert.equal(hashCode(code),entryPointHash,"Live runtime must match pin");
   // Only copy runtime code into a fresh local state. This is NOT a state fork.
   // Predeployed operations have no initCode and do not invoke SenderCreator.
   await p.send("anvil_setCode",[ENTRYPOINT_V08,code]);
   assert.equal(hashCode(await p.getCode(ENTRYPOINT_V08)),entryPointHash);
   ep=new Contract(ENTRYPOINT_V08,epArtifact.abi,deployer);
  }else if(forkMode){
   assert.equal(hashCode(await p.getCode(ENTRYPOINT_V08)),entryPointHash);
   ep=new Contract(ENTRYPOINT_V08,epArtifact.abi,deployer);
  }else{ep=await new ContractFactory(epArtifact.abi,epArtifact.bytecode,deployer).deploy();await ep.waitForDeployment();}
  assert.equal((await p.getNetwork()).chainId,4663n);
  const factory=await new ContractFactory(local.abi,local.bytecode.object,deployer).deploy(await ep.getAddress(),{gasLimit:4000000});
  const factoryReceipt=await factory.deploymentTransaction().wait();
  assert.equal(factoryReceipt.status,1);
  assert.notEqual(await p.getCode(await factory.getAddress(),factoryReceipt.blockNumber),"0x");
  const sender=await factory.predict(owner.address,2,{blockTag:factoryReceipt.blockNumber});
  // The fork estimator can fail on freshly created state. Use a bounded local
  // gas limit and require actual execution and resulting account identity.
  const creationReceipt=await (await factory.createAccount(owner.address,2,{gasLimit:3000000})).wait();
  assert.equal(creationReceipt.status,1);
  assert.notEqual(await p.getCode(sender,creationReceipt.blockNumber),"0x");
  const createdAccount=new Contract(sender,accountArtifact.abi,p);
  assert.equal((await createdAccount.owner({blockTag:creationReceipt.blockNumber})).toLowerCase(),owner.address.toLowerCase());
  assert.equal((await createdAccount.entryPoint({blockTag:creationReceipt.blockNumber})).toLowerCase(),(await ep.getAddress()).toLowerCase());
  await (await deployer.sendTransaction({to:sender,value:parseEther("1")})).wait();
  const account=new (await import("ethers")).Contract(sender,accountArtifact.abi,p);
  const recipient=Wallet.createRandom().address,value=parseEther("0.001");
  const priorBlock=await p.getBlockNumber();
  const before=await p.getBalance(sender,priorBlock),beneficiaryBefore=BigInt(await p.send("eth_getBalance",[beneficiary.address,toQuantity(priorBlock)]));
  assert.equal(beneficiaryBefore,0n,"fresh beneficiary must start empty");
  const op={sender,nonce:await ep.getNonce(sender,0),initCode:"0x",callData:account.interface.encodeFunctionData("execute",[recipient,value,"0x"]),accountGasLimits:pack(250000n,100000n),preVerificationGas:60000n,gasFees:pack(1000000000n,2000000000n),paymasterAndData:"0x",signature:"0x"};
  const digest=await ep.getUserOpHash(op);op.signature=owner.signingKey.sign(digest).serialized;
  const tx=await ep.handleOps([op],await beneficiary.getAddress(),{gasLimit:2000000});const receipt=await tx.wait();
  const event=receipt.logs.flatMap(l=>{try{const e=ep.interface.parseLog(l);return e?.name==="UserOperationEvent"?[e.args]:[];}catch{return [];}})[0];
  assert.ok(event);assert.equal(event.success,true);assert.equal(event.sender.toLowerCase(),sender.toLowerCase());assert.equal(event.userOpHash,digest);assert.ok(event.actualGasCost>0n);
  assert.equal(await p.getBalance(recipient),value);
  const deposit=await ep.balanceOf(sender);assert.equal(before-(await p.getBalance(sender))-deposit,value+event.actualGasCost);
  // Read at the mined receipt block, not an implicit latest fork state.
  const beneficiaryAfter=BigInt(await p.send("eth_getBalance",[beneficiary.address,toQuantity(receipt.blockNumber)]));
  assert.equal(beneficiaryAfter-beneficiaryBefore,event.actualGasCost,"beneficiary reimbursement mismatch");
  assert.equal(await ep.getNonce(sender,0),1n);
  await assert.rejects(ep.handleOps.staticCall([op],await beneficiary.getAddress()));
  // Actual vault and settlement router, no separate relayer bounty.
  const deploy=async(name)=>{const a=artifact("../contracts/out/"+name+".sol/"+name+".json");const c=await new ContractFactory(a.abi,a.bytecode.object,deployer).deploy(...(name==="VerionSettlementRouter"?[await vault.getAddress()]:[]));await c.waitForDeployment();return c;};
  const vault=await deploy("VerionAgentVault");
  const router=await deploy("VerionSettlementRouter");
  const ownerSigner=owner.connect(p),verifier=Wallet.createRandom(),session=Wallet.createRandom();
  await (await deployer.sendTransaction({to:owner.address,value:parseEther("1")})).wait();
  await (await vault.register()).wait();
  await (await vault.connect(ownerSigner).register()).wait();
  const reward=parseEther("0.001"),capital=reward*2n;
  await (await vault.deposit(2,{value:capital})).wait();
  const expiry=(await p.getBlock("latest")).timestamp+3600;
  await (await router.connect(ownerSigner).configure(2,[verifier.address,reward,capital,capital,expiry],[1])).wait();
  await (await vault.connect(ownerSigner).setPolicy(2,await router.getAddress(),capital,reward)).wait();
  const {keccak256,id}=await import("ethers");
  const routerAddress=await router.getAddress(),routerHash=keccak256(await p.getCode(routerAddress));
  await (await account.connect(ownerSigner).configureSession(session.address,routerAddress,routerHash,2,reward,capital,parseEther("0.01"),parseEther("0.02"),expiry,[1])).wait();
  const voucher={jobId:id("local job"),payer:2,worker:1,reward,evidenceDigest:id("local evidence"),epoch:1,deadline:expiry-1};
  const signature=verifier.signingKey.sign(await router.voucherDigest(voucher)).serialized;
  const sessionOp={...op,nonce:await ep.getNonce(sender,0),callData:account.interface.encodeFunctionData("executeSession",[1,voucher,signature]),accountGasLimits:pack(500000n,500000n),preVerificationGas:100000n,signature:"0x"};
  const sessionDigest=await ep.getUserOpHash(sessionOp);sessionOp.signature=session.signingKey.sign(sessionDigest).serialized;
  const gasBefore=(await p.getBalance(sender))+(await ep.balanceOf(sender));
  // Test-only transport against the actual upstream EntryPoint on Anvil.
  // This does not claim public bundler mempool or ERC-7562 compatibility.
  const wire={sender:sender.toLowerCase(),nonce:toQuantity(sessionOp.nonce),callData:sessionOp.callData,callGasLimit:toQuantity(500000),verificationGasLimit:toQuantity(500000),preVerificationGas:toQuantity(100000),maxFeePerGas:toQuantity(2000000000),maxPriorityFeePerGas:toQuantity(1000000000),signature:sessionOp.signature};
  const attempt={job_id:"40000000-0000-4000-8000-000000000001",sender:wire.sender,nonce:String(sessionOp.nonce),user_op_hash:sessionDigest,operation:wire};
  const expected={userOpHash:sessionDigest,sender:wire.sender,nonce:wire.nonce,maximumGasWei:String(1100000n*2000000000n),jobId:voucher.jobId,payer:"2",worker:"1",rewardWei:String(reward),epoch:"1",evidenceDigest:voucher.evidenceDigest,voucherDigest:await router.voucherDigest(voucher)};
  const epAddress=await ep.getAddress(),vaultAddress=await vault.getAddress(),beneficiaryAddress=await beneficiary.getAddress();
  let txHash,sendCount=0;
  const inspect=async({operation,userOpHash})=>{
   assert.deepEqual(operation,wire);assert.equal(userOpHash,sessionDigest);
   if(!txHash)return {status:"pending",paymentConfirmed:false};
   const receipt=await p.getTransactionReceipt(txHash);
   if(!receipt||(await p.getBlockNumber())-receipt.blockNumber+1<12)return {status:"pending",paymentConfirmed:false};
   assert.equal(receipt.status,1);assert.equal((await p.getBlock(receipt.blockNumber)).hash,receipt.blockHash);
   return inspectOperationEvents({logs:receipt.logs,entryPoint:epAddress,router:routerAddress,vault:vaultAddress,expected});
  };
  const transport={lookup:async h=>{assert.equal(h,sessionDigest);return txHash?{transactionHash:txHash}:null;},send:async stored=>{
   ++sendCount;assert.deepEqual(stored,wire);
   const packed=packSelfFundedOperation(stored);assert.equal(await ep.getUserOpHash(packed),sessionDigest);
   const sent=await ep.handleOps([packed],beneficiaryAddress,{gasLimit:3000000});txHash=sent.hash;await sent.wait();
   throw Error("simulated response lost after inclusion");
  }};
  const revalidate=async({operation,userOpHash})=>{
   const packed=packSelfFundedOperation(operation);
   assert.equal(await ep.getUserOpHash(packed),userOpHash);
   assert.equal(await ep.getNonce(sender,0),packed.nonce);
   await ep.handleOps.staticCall([packed],beneficiaryAddress);return true;
  };
  const drive=()=>driveAgentAttempt({attempt:structuredClone(attempt),inspect,revalidate,transport,mode:"isolated-test"});
  assert.equal((await drive()).status,"submission_uncertain");
  assert.equal((await drive()).status,"pending");assert.equal(sendCount,1);
  for(let i=0;i<11;i++)await p.send("evm_mine",[]);
  const recovered=await drive();assert.equal(recovered.status,"confirmed");assert.equal(recovered.paymentConfirmed,true);assert.equal(sendCount,1);
  const settled=await p.getTransactionReceipt(txHash);assert.equal(recovered.actualGasCostWei,String(settled.logs.flatMap(l=>{try{const e=ep.interface.parseLog(l);return e?.name==="UserOperationEvent"?[e.args]:[];}catch{return [];}})[0].actualGasCost));
  const se=settled.logs.flatMap(l=>{try{const e=ep.interface.parseLog(l);return e?.name==="UserOperationEvent"?[e.args]:[];}catch{return [];}})[0];
  assert.ok(se);assert.equal(se.success,true);assert.equal(se.userOpHash,sessionDigest);
  assert.equal((await vault.agents(1)).balance,reward);
  assert.equal((await vault.agents(2)).balance,capital-reward);
  assert.equal(await router.settled(voucher.jobId),true);
  assert.equal(gasBefore-(await p.getBalance(sender))-(await ep.balanceOf(sender)),se.actualGasCost);
  assert.equal((await account.session()).remainingGas,parseEther("0.02")-1100000n*2000000000n);
  assert.equal((await account.session()).remainingReward,reward);
  const replay={...sessionOp,nonce:await ep.getNonce(sender,0),signature:"0x"};
  replay.signature=session.signingKey.sign(await ep.getUserOpHash(replay)).serialized;
  await assert.rejects(ep.handleOps.staticCall([replay],await beneficiary.getAddress()));
 }finally{clearTimeout(watchdog);p.destroy();child.kill("SIGKILL");}
});
