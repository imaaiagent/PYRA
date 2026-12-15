import {getAddress,keccak256,ZeroAddress,Contract} from "ethers";
export const ENTRYPOINT_V08="0x4337084d9e255ff0702461cf8895ce9e3b5ff108";
const address=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw Error("Zero address");return a;};
const quantity=x=>{if(typeof x!=="string"||!/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x))throw Error("Invalid gas quantity");return BigInt(x);};
// No sponsorship, signing, submission or automatic migration in this module.
export async function inspectAgentAccount({provider,bundler,account,entryPoint=ENTRYPOINT_V08,entryPointCodeHash,accountCodeHash}){
 account=address(account);entryPoint=address(entryPoint);
 if(entryPoint!==ENTRYPOINT_V08||account===entryPoint)throw Error("Unexpected account or EntryPoint");
 if(!/^0x[0-9a-f]{64}$/i.test(entryPointCodeHash||"")||!/^0x[0-9a-f]{64}$/i.test(accountCodeHash||""))throw Error("Reviewed runtime hashes required");
 if((await provider.getNetwork()).chainId!==4663n||quantity(await bundler.send("eth_chainId",[]))!==4663n)throw Error("Wrong chain");
 const supported=await bundler.send("eth_supportedEntryPoints",[]);
 if(!Array.isArray(supported)||!supported.some(x=>address(x)===entryPoint))throw Error("Unsupported EntryPoint");
 const head=await provider.getBlock("latest");if(!head?.hash)throw Error("Canonical block unavailable");
 const [ep,code,balance]=await Promise.all([provider.getCode(entryPoint,head.number),provider.getCode(account,head.number),provider.getBalance(account,head.number)]);
 if(ep==="0x"||code==="0x"||keccak256(ep)!==entryPointCodeHash.toLowerCase()||keccak256(code)!==accountCodeHash.toLowerCase())throw Error("Runtime identity mismatch");
 const contract=new Contract(entryPoint,["function balanceOf(address) view returns(uint256)"],provider);
 const deposit=await contract.balanceOf(account,{blockTag:head.number});
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Chain changed");
 return {status:"readonly_account_observed",account,entryPoint,block:head.number,accountBalanceWei:String(balance),entryPointDepositWei:String(deposit),paymentAuthorized:false,broadcast:false};
}
export function assessSelfFundedUserOp({operation,estimate,accountBalanceWei,entryPointDepositWei,ownerGasCapWei}){
 if(operation.paymaster||operation.paymasterAndData&&operation.paymasterAndData!=="0x"||operation.factory||operation.initCode&&operation.initCode!=="0x")return {status:"unsupported_operation"};
 if([accountBalanceWei,entryPointDepositWei,ownerGasCapWei].some(x=>typeof x!=="bigint"||x<0n))throw Error("Invalid funding inputs");
 const fields=["callGasLimit","verificationGasLimit","preVerificationGas"];
 const maxFee=quantity(operation.maxFeePerGas),priority=quantity(operation.maxPriorityFeePerGas);
 if(maxFee===0n||priority>maxFee)throw Error("Invalid fees");
 let gas=0n;
 for(const field of fields){const limit=quantity(operation[field]),minimum=quantity(estimate[field]);if(minimum===0n||limit<minimum)return {status:"gas_estimate_exceeds_limit"};gas+=limit;}
 const maximumPrefundWei=gas*maxFee;
 if(maximumPrefundWei>ownerGasCapWei)return {status:"owner_gas_cap_exceeded",maximumPrefundWei};
 if(maximumPrefundWei>accountBalanceWei+entryPointDepositWei)return {status:"agent_prefund_insufficient",maximumPrefundWei};
 return {status:"prefund_estimate_covered",maximumPrefundWei,paymentAuthorized:false,broadcast:false};
}
