import {JsonRpcProvider,FetchRequest,keccak256,getAddress} from "ethers";
import {ENTRYPOINT_V08} from "./agent-aa-preflight.mjs";
import {ROBINHOOD} from "./robinhood-network.mjs";
export async function probeBundler({provider,bundler}){
 const chain=await provider.getNetwork();
 if(chain.chainId!==4663n)throw Error("Wrong RPC network");
 const block=await provider.getBlock("latest");
 if(!block?.hash)throw Error("Canonical block unavailable");
 const code=await provider.getCode(ENTRYPOINT_V08,block.number);
 if(code==="0x")throw Error("EntryPoint absent");
 if((await provider.getBlock(block.number))?.hash!==block.hash)throw Error("Chain changed");
 const observed={chainId:4663,entryPoint:ENTRYPOINT_V08,observedCodeHash:keccak256(code),block:block.number,paymentAuthorized:false,broadcast:false};
 try{
  const id=await bundler.send("eth_chainId",[]);
  if(typeof id!=="string"||!/^0x[0-9a-f]+$/i.test(id)||BigInt(id)!==4663n)return {...observed,status:"bundler_network_mismatch"};
  const points=await bundler.send("eth_supportedEntryPoints",[]);
  if(!Array.isArray(points)||!points.some(x=>getAddress(x).toLowerCase()===ENTRYPOINT_V08))return {...observed,status:"entrypoint_not_supported"};
  return {...observed,status:"bundler_methods_observed"};
 }catch{return {...observed,status:"bundler_unavailable"};}
}
function rpc(url){
 const u=new URL(url);
 if(u.protocol!=="https:"||u.username||u.password)throw Error("HTTPS endpoint required");
 const req=new FetchRequest(url);req.timeout=15000;
 return new JsonRpcProvider(req,4663,{staticNetwork:false,batchMaxCount:1,cacheTimeout:-1});
}
// Prefer an explicitly configured bundler, otherwise probe the existing RPC.
 // Neither URLs nor raw provider exceptions are emitted.
export async function probeConfiguredBundler(env=process.env,{makeRpc=rpc,probe=probeBundler}={}){
 let p,b;
 const source=env.ROBINHOOD_BUNDLER_URL?"dedicated_bundler":env.ROBINHOOD_RPC_URL?"configured_rpc":"public_rpc";
 try{
  p=makeRpc(env.ROBINHOOD_RPC_URL||ROBINHOOD.rpcUrl);
  b=makeRpc(env.ROBINHOOD_BUNDLER_URL||env.ROBINHOOD_RPC_URL||ROBINHOOD.rpcUrl);
  const result=await probe({provider:p,bundler:b});
  return {...result,source,paymentAuthorized:false,broadcast:false};
 }catch{return {status:"rpc_probe_unavailable",source,paymentAuthorized:false,broadcast:false};}
 finally{p?.destroy();b?.destroy();}
}
if(process.argv.includes("--probe")){
 console.log("VERION AA capability",JSON.stringify(await probeConfiguredBundler()));
}
