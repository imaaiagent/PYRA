import {Contract,getAddress,ZeroAddress,keccak256,JsonRpcProvider} from "ethers";
import {assertRouterQueueConfig} from "./router-queue-config.mjs";
import {assertRouterPilot} from "./router-pilot-worker.mjs";
import {robinhoodRpcUrl,robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {pathToFileURL} from "node:url";
const addr=x=>{const a=getAddress(x);if(a===ZeroAddress)throw Error("Zero address");return a.toLowerCase();};
export async function deploymentPreflight({provider,env=process.env}){
 assertRouterQueueConfig(env);
 assertRouterPilot(env,env.ROUTER_TEST_JOB_ID,env.ROUTER_TEST_OWNER);
 const router=addr(env.ROUTER_ADDRESS),vault=addr(robinhoodVaultAddress(env)),owner=addr(env.ROUTER_TEST_OWNER),verifier=addr(env.ROUTER_VERIFIER_ADDRESS),relayer=addr(env.ROUTER_RELAYER_ADDRESS);
 if(new Set([router,vault,owner,verifier,relayer]).size!==5)throw Error("Roles must be distinct");
 if(!/^0x[0-9a-f]{64}$/i.test(env.ROUTER_CODE_HASH||""))throw Error("Pinned router code hash required");
 if(!/^[1-9][0-9]{0,30}$/.test(env.ROUTER_MAX_TX_GAS_WEI||""))throw Error("Explicit execution gas cap required");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong network");
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.number))throw Error("No canonical head");
 const code=await provider.getCode(router,head.number);
 if(code==="0x"||keccak256(code)!==env.ROUTER_CODE_HASH.toLowerCase())throw Error("Router code mismatch");
 if(await provider.getCode(vault,head.number)==="0x")throw Error("Vault code missing");
 const at={blockTag:head.number};
 const contract=new Contract(router,["function vault() view returns(address)"],provider);
 if(addr(await contract.vault(at))!==vault)throw Error("Vault binding mismatch");
 const v=new Contract(vault,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const agent=await v.agents(env.ROUTER_TEST_PAYER_AGENT_ID,at);
 if(addr(agent.owner)!==owner)throw Error("Payer owner mismatch");
 const balance=await provider.getBalance(relayer,head.number);
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Chain changed");
 return {status:"readonly_checks_passed",block:head.number,router,vault,owner,verifier,relayer,operatorAuthorized:agent.operator.toLowerCase()===router,relayerBalanceWei:String(balance),executionGasCapWei:env.ROUTER_MAX_TX_GAS_WEI,executionGasFunded:balance>=BigInt(env.ROUTER_MAX_TX_GAS_WEI),publicLaunchApproved:false,additionalRollupFeesVerified:false,operationalIsolationVerified:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const provider=new JsonRpcProvider(robinhoodRpcUrl(),undefined,{batchMaxCount:1});
 try{console.log(JSON.stringify(await deploymentPreflight({provider}),null,2));}
 catch{console.error("Router preflight failed; inspect pinned configuration and network");process.exitCode=1;}
 finally{provider.destroy();}
}
