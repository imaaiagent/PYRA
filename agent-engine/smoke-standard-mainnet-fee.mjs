import {JsonRpcProvider} from "ethers";
import {ROBINHOOD} from "./robinhood-network.mjs";
import {probeStandardMainnetFee} from "./standard-mainnet-fee.mjs";
const provider=new JsonRpcProvider(process.env.ROBINHOOD_RPC_URL||ROBINHOOD.rpcUrl,undefined,{batchMaxCount:1,cacheTimeout:-1});
try{const result=await probeStandardMainnetFee({provider,router:"0xe44e339bc45cb3d5b13075961955f0c027c00363",vault:"0x4e9b24d205c73e73cfef44615055151f531aa482",routerCodeHash:"0x25c73e569080c60354d725d1ded23e35a1b3fa3d44d5764f7eb9203a2e80e6a0"});console.log("Standard fee capability",JSON.stringify(result));}finally{provider.destroy();}
