import {JsonRpcProvider,Contract} from "ethers";
import {ROBINHOOD,ROBINHOOD_V4} from "./robinhood-network.mjs";
import {executeRegisteredTask,verifyRegisteredTask} from "./capability-registry.mjs";
const provider=new JsonRpcProvider(process.env.ROBINHOOD_RPC_URL||ROBINHOOD.rpcUrl,undefined,{batchMaxCount:1,cacheTimeout:-1});
try{
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong Robinhood network");
 const head=await provider.getBlockNumber(),block=head-16;
 if(block<1)throw Error("Confirmed block unavailable");
 const before=await provider.getBlock(block);
 if(!before?.hash)throw Error("Historical block unavailable");
 for(const addr of Object.values(ROBINHOOD_V4))if((await provider.getCode(addr,block))==="0x")throw Error("Uniswap bytecode missing");
 const view=new Contract(ROBINHOOD_V4.stateView,["function poolManager() view returns(address)"],provider);
 if((await view.poolManager({blockTag:block})).toLowerCase()!==ROBINHOOD_V4.poolManager)throw Error("V4 deployment mismatch");
 for(const task of [{type:"chain_snapshot"},{type:"contract_security_report",contract:"0x4e9b24d205c73e73cfef44615055151f531aa482",blockNumber:block},{type:"abi_codec_development",functions:[{name:"totalSupply",inputs:[],outputs:["uint256"],mutability:"view"}]}]){
  const out=await executeRegisteredTask(task,provider);
  const evidence=await verifyRegisteredTask(task,out,provider);
  if(evidence.state!=="evidence_verified"||evidence.paymentAuthorized!==false)throw Error("Unexpected evidence state");
  console.log("PASS Robinhood read-only capability",task.type,out.digest);
 }
 const after=await provider.getBlock(block);
 if(after.hash!==before.hash)throw Error("Historical block changed");
 console.log("PASS Robinhood chain and V4 deployment",JSON.stringify({chainId:4663,block,blockHash:before.hash,paymentAuthorized:false}));
}finally{provider.destroy();}
