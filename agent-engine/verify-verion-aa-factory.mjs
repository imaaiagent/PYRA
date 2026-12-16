import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {JsonRpcProvider,Contract,getAddress,keccak256,AbiCoder,getCreate2Address,solidityPacked,Interface,toQuantity} from "ethers";
import {ROBINHOOD} from "./robinhood-network.mjs";
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url)));
const d=read("./aa-factory-deployment.json"),vaultDeployment=read("./router-deployment.json");
const a=read("../contracts/out/VerionAgentAccount.sol/VerionAgentAccountFactory.json");
const account=read("../contracts/out/VerionAgentAccount.sol/VerionAgentAccount.json");
const p=new JsonRpcProvider(ROBINHOOD.rpcUrl,4663,{batchMaxCount:1,cacheTimeout:-1});
const addr=x=>getAddress(x).toLowerCase();
try{
 if((await p.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const head=await p.getBlock("latest");
 if(!head?.hash)throw Error("Head unavailable");
 const [r,t,epCode,code]=await Promise.all([p.getTransactionReceipt(d.transactionHash),p.getTransaction(d.transactionHash),p.getCode(d.entryPoint,head.number),p.getCode(d.address,head.number)]);
 if(!r||!t||r.status!==1||r.blockNumber!==d.deploymentBlock||addr(r.contractAddress)!==addr(d.address)||t.to!==null||t.value!==0n||head.number-r.blockNumber+1<12)throw Error("Receipt mismatch or insufficient confirmations");
 if((await p.getBlock(r.blockNumber))?.hash!==r.blockHash)throw Error("Noncanonical receipt");
 if(keccak256(epCode)!==d.entryPointCodeHash)throw Error("EntryPoint runtime mismatch");
 const word=d.entryPoint.slice(2).padStart(64,"0");
 if(t.data.toLowerCase()!==a.bytecode.object.toLowerCase()+word)throw Error("Creation mismatch");
 let runtime=a.deployedBytecode.object.slice(2).toLowerCase();
 const refs=Object.values(a.deployedBytecode.immutableReferences||{}).flat();
 if(!refs.length||refs.some(x=>x.length!==32||!Number.isSafeInteger(x.start)||x.start<0||x.start*2+64>runtime.length))throw Error("Invalid immutable references");
 for(const x of refs)runtime=runtime.slice(0,x.start*2)+word+runtime.slice(x.start*2+64);
 if(code.toLowerCase()!=="0x"+runtime)throw Error("Factory runtime mismatch");
 const at={blockTag:head.number},factory=new Contract(d.address,a.abi,p);
 if(addr(await factory.entryPoint(at))!==d.entryPoint)throw Error("EntryPoint binding mismatch");
 const vault=new Contract(vaultDeployment.vaultAddress,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],p);
 const agent=await vault.agents(2,at),owner=addr(agent.owner);
 if(owner==="0x0000000000000000000000000000000000000000")throw Error("Agent missing");
 const coder=AbiCoder.defaultAbiCoder(),salt=keccak256(coder.encode(["address","uint256"],[owner,2]));
 const initHash=keccak256(account.bytecode.object+coder.encode(["address","address"],[owner,d.entryPoint]).slice(2));
 const predicted=addr(getCreate2Address(d.address,salt,initHash));
 if(addr(await factory.predict(owner,2,at))!==predicted)throw Error("CREATE2 prediction mismatch");
 const existing=await p.getCode(predicted,head.number);
 if(existing!=="0x"){
  const deployed=new Contract(predicted,account.abi,p);
  if(addr(await deployed.owner(at))!==owner||addr(await deployed.entryPoint(at))!==d.entryPoint)throw Error("Existing account identity mismatch");
 }
 const payload={chainId:4663,from:owner,to:d.address,data:factory.interface.encodeFunctionData("createAccount",[owner,2]),value:"0x0"};
 const gas=existing==="0x"?await p.estimateGas({from:payload.from,to:payload.to,data:payload.data,value:0n}):0n;
 const price=(await p.getFeeData()).gasPrice;
 if(price===null||price<=0n)throw Error("Gas price unavailable");
 if((await p.getBlock(head.number))?.hash!==head.hash)throw Error("Chain changed");
 const result={factory:d.address,factoryRuntimeHash:keccak256(code),entryPoint:d.entryPoint,block:head.number,confirmations:head.number-r.blockNumber+1,agentId:2,owner,predictedAccount:predicted,accountDeployed:existing!=="0x",accountRuntimeHash:existing==="0x"?null:keccak256(existing),accountBalanceWei:String(await p.getBalance(predicted,head.number)),creationGasUnits:String(gas),indicativeCreationFeeWei:String(gas*price),paymentAuthorized:false,broadcast:false};
 console.log("PASS VERION factory deployment and account preview",JSON.stringify(result));
 const dir=new URL("../contracts/wallet-deployment/",import.meta.url);mkdirSync(dir,{recursive:true});
 writeFileSync(new URL("aa-agent2-preview.json",dir),JSON.stringify({...result,transaction:payload},null,2));
}finally{p.destroy();}
