import {getAddress,ZeroAddress} from "ethers";
export const ROBINHOOD=Object.freeze({chainId:4663,chainIdHex:"0x1237",name:"Robinhood Chain",symbol:"ETH",decimals:18,rpcUrl:"https://rpc.mainnet.chain.robinhood.com",explorer:"https://robinhoodchain.blockscout.com"});
export const ROBINHOOD_V4=Object.freeze({poolManager:"0x8366a39cc670b4001a1121b8f6a443a643e40951",stateView:"0xf3334192d15450cdd385c8b70e03f9a6bd9e673b"});
const address=(value,label)=>{if(!value)throw Error(label+" required");const a=getAddress(value);if(a===ZeroAddress)throw Error(label+" must not be zero");return a;};
export function robinhoodConfig(env=process.env){
 const rpcUrl=env.ROBINHOOD_RPC_URL||ROBINHOOD.rpcUrl;
 if(new URL(rpcUrl).protocol!=="https:")throw Error("HTTPS Robinhood RPC required");
 const vault=address(env.ROBINHOOD_VAULT_ADDRESS,"Robinhood vault");
 const deploymentBlock=Number(env.ROBINHOOD_VAULT_DEPLOYMENT_BLOCK);
 if(!Number.isSafeInteger(deploymentBlock)||deploymentBlock<1)throw Error("Robinhood vault deployment block required");
 const poolManager=address(env.ROBINHOOD_V4_POOL_MANAGER||ROBINHOOD_V4.poolManager,"Robinhood V4 PoolManager");
 const stateView=address(env.ROBINHOOD_V4_STATE_VIEW||ROBINHOOD_V4.stateView,"Robinhood V4 StateView");
 if(new Set([vault,poolManager,stateView]).size!==3)throw Error("Deployment addresses must be distinct");
 if(env.PAYMENT_EXECUTION_ENABLED==="true"||env.SETTLEMENT_EXECUTION_ENABLED==="true")throw Error("Robinhood migration payment execution must remain disabled");
 return {...ROBINHOOD,rpcUrl,vault,deploymentBlock,poolManager,stateView};
}
export async function verifyRobinhoodDeployment(provider,cfg){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong Robinhood chain");
 const head=await provider.getBlockNumber();
 if(!Number.isSafeInteger(head)||head<cfg.deploymentBlock)throw Error("Invalid Robinhood deployment block");
 for(const a of [cfg.vault,cfg.poolManager,cfg.stateView]){
  const code=await provider.getCode(a);
  if(typeof code!=="string"||!/^0x(?:[0-9a-f]{2})+$/i.test(code))throw Error("Missing deployed contract code: "+a);
 }
 return {chainId:4663,head,contractsPresent:true,paymentAuthorized:false};
}
