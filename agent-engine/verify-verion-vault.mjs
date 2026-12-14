import {readFileSync} from "node:fs";
import {JsonRpcProvider,Contract,getAddress,keccak256} from "ethers";
import {ROBINHOOD} from "./robinhood-network.mjs";
const d=JSON.parse(readFileSync(new URL("./verion-deployment.json",import.meta.url)));
const artifact=JSON.parse(readFileSync(new URL("../contracts/out/VerionAgentVault.sol/VerionAgentVault.json",import.meta.url)));
const p=new JsonRpcProvider(ROBINHOOD.rpcUrl);
try{
 if((await p.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const [r,t,head]=await Promise.all([p.getTransactionReceipt(d.transactionHash),p.getTransaction(d.transactionHash),p.getBlockNumber()]);
 if(!r||!t||r.status!==1||r.blockNumber!==d.deploymentBlock||getAddress(r.contractAddress)!==getAddress(d.address)||t.to!==null||t.value!==0n||head-r.blockNumber<12)throw Error("Deployment receipt mismatch or insufficient confirmations");
 if(t.data.toLowerCase()!==artifact.bytecode.object.toLowerCase())throw Error("Creation bytecode mismatch");
 const code=await p.getCode(d.address);
 if(code==="0x"||code.toLowerCase()!==artifact.deployedBytecode.object.toLowerCase())throw Error("Runtime bytecode mismatch");
 const vault=new Contract(d.address,artifact.abi,p);
 const [count,liability,balance]=await Promise.all([vault.count(),vault.totalLiability(),p.getBalance(d.address)]);
 if(balance<liability)throw Error("Vault insolvent");
 console.log("PASS VERION deployment",JSON.stringify({chainId:4663,address:d.address,block:r.blockNumber,confirmations:head-r.blockNumber+1,runtimeHash:keccak256(code),agents:String(count),liabilityWei:String(liability),balanceWei:String(balance),paymentAuthorized:false}));
}finally{p.destroy();}
