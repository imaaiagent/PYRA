import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawn} from "node:child_process";
import {JsonRpcProvider,Wallet,ContractFactory,parseEther,zeroPadValue,toBeHex} from "ethers";
const artifact=(path)=>JSON.parse(readFileSync(new URL(path,import.meta.url)));
const pack=(a,b)=>zeroPadValue(toBeHex((a<<128n)|b),32);
test("upstream v0.8 EntryPoint executes owner operation and charges agent prefund", {timeout:90000},async()=>{
 const child=spawn("anvil",["--port","18547","--chain-id","4663","--silent"],{stdio:"ignore"});
 const p=new JsonRpcProvider("http://127.0.0.1:18547",4663,{cacheTimeout:-1});
 try{
  let ready=false;
  for(let i=0;i<40;i++){try{await p.send("eth_chainId",[]);ready=true;break;}catch{await new Promise(r=>setTimeout(r,250));}}
  assert.ok(ready,"local chain unavailable");
  const deployer=await p.getSigner(0),beneficiary=await p.getSigner(1),owner=Wallet.createRandom();
  const epArtifact=artifact("./node_modules/@account-abstraction/contracts/artifacts/EntryPoint.json");
  const local=artifact("../contracts/out/VerionAgentAccount.sol/VerionAgentAccountFactory.json");
  const accountArtifact=artifact("../contracts/out/VerionAgentAccount.sol/VerionAgentAccount.json");
  const ep=await new ContractFactory(epArtifact.abi,epArtifact.bytecode,deployer).deploy();await ep.waitForDeployment();
  const factory=await new ContractFactory(local.abi,local.bytecode.object,deployer).deploy(await ep.getAddress());await factory.waitForDeployment();
  const sender=await factory.predict(owner.address,2);
  await (await factory.createAccount(owner.address,2)).wait();
  await (await deployer.sendTransaction({to:sender,value:parseEther("1")})).wait();
  const account=new (await import("ethers")).Contract(sender,accountArtifact.abi,p);
  const recipient=Wallet.createRandom().address,value=parseEther("0.001");
  const before=await p.getBalance(sender),beneficiaryBefore=await p.getBalance(await beneficiary.getAddress());
  const op={sender,nonce:await ep.getNonce(sender,0),initCode:"0x",callData:account.interface.encodeFunctionData("execute",[recipient,value,"0x"]),accountGasLimits:pack(250000n,100000n),preVerificationGas:60000n,gasFees:pack(1000000000n,2000000000n),paymasterAndData:"0x",signature:"0x"};
  const digest=await ep.getUserOpHash(op);op.signature=owner.signingKey.sign(digest).serialized;
  const tx=await ep.handleOps([op],await beneficiary.getAddress(),{gasLimit:2000000});const receipt=await tx.wait();
  const event=receipt.logs.flatMap(l=>{try{const e=ep.interface.parseLog(l);return e?.name==="UserOperationEvent"?[e.args]:[];}catch{return [];}})[0];
  assert.ok(event);assert.equal(event.success,true);assert.equal(event.sender.toLowerCase(),sender.toLowerCase());assert.equal(event.userOpHash,digest);assert.ok(event.actualGasCost>0n);
  assert.equal(await p.getBalance(recipient),value);
  const deposit=await ep.balanceOf(sender);assert.equal(before-(await p.getBalance(sender))-deposit,value+event.actualGasCost);
  assert.equal((await p.getBalance(await beneficiary.getAddress()))-beneficiaryBefore,event.actualGasCost);
  assert.equal(await ep.getNonce(sender,0),1n);
  await assert.rejects(ep.handleOps.staticCall([op],await beneficiary.getAddress()));
 }finally{p.destroy();child.kill();}
});
