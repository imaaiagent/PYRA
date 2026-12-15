import {readFileSync} from "node:fs";
import {JsonRpcProvider,Contract,getAddress,keccak256} from "ethers";
import {ROBINHOOD} from "./robinhood-network.mjs";
const d=JSON.parse(readFileSync(new URL("./router-deployment.json",import.meta.url)));
const a=JSON.parse(readFileSync(new URL("../contracts/out/VerionSettlementRouter.sol/VerionSettlementRouter.json",import.meta.url)));
const p=new JsonRpcProvider(ROBINHOOD.rpcUrl);
try{
 if((await p.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const [r,t,head]=await Promise.all([p.getTransactionReceipt(d.transactionHash),p.getTransaction(d.transactionHash),p.getBlockNumber()]);
 if(!r||!t||r.status!==1||r.blockNumber!==d.deploymentBlock||getAddress(r.contractAddress)!==getAddress(d.address)||t.to!==null||t.value!==0n||head-r.blockNumber<12)throw Error("Receipt mismatch or insufficient confirmations");
 if((await p.getBlock(r.blockNumber))?.hash!==r.blockHash)throw Error("Noncanonical receipt");
 const word=d.vaultAddress.slice(2).toLowerCase().padStart(64,"0");
 if(t.data.toLowerCase()!==a.bytecode.object.toLowerCase()+word)throw Error("Creation mismatch");
 let runtime=a.deployedBytecode.object.slice(2).toLowerCase();
 const refs=Object.values(a.deployedBytecode.immutableReferences||{}).flat();
 if(!refs.length||refs.some(x=>x.length!==32||!Number.isSafeInteger(x.start)||x.start<0||x.start*2+64>runtime.length))throw Error("Invalid immutable references");
 for(const x of refs)runtime=runtime.slice(0,x.start*2)+word+runtime.slice(x.start*2+64);
 const code=await p.getCode(d.address);
 if(code.toLowerCase()!=="0x"+runtime)throw Error("Runtime mismatch");
 const router=new Contract(d.address,a.abi,p);
 if(getAddress(await router.vault())!==getAddress(d.vaultAddress))throw Error("Vault mismatch");
 console.log("PASS VERION router deployment",JSON.stringify({address:d.address,vault:d.vaultAddress,chainId:4663,block:r.blockNumber,runtimeHash:keccak256(code),confirmations:head-r.blockNumber+1,paymentAuthorized:false}));
}finally{p.destroy();}
