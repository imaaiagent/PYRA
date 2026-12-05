import {AbiCoder,keccak256} from "ethers";
const address=v=>{const a=String(v??"").trim().toLowerCase();if(!/^0x[0-9a-f]{40}$/.test(a))throw Error("Enter valid pool currency, token and hook addresses");return a;};
const integer=(v,min,max)=>{if(!/^\d+$/.test(String(v)))throw Error("Enter integer pool parameters and block numbers");const n=Number(v);if(!Number.isSafeInteger(n)||n<min||n>max)throw Error("Pool parameter outside permitted range");return n;};
export function volumeAssignment(fields){
 const currency0=address(fields.currency0),currency1=address(fields.currency1),token=address(fields.token),hooks=address(fields.hooks);
 const fee=integer(fields.fee,0,8388608),tickSpacing=integer(fields.tickSpacing,1,32767),fromBlock=integer(fields.fromBlock,1,Number.MAX_SAFE_INTEGER),blockNumber=integer(fields.toBlock,1,Number.MAX_SAFE_INTEGER);
 if(currency0>=currency1||![currency0,currency1].includes(token)||fee>1000000&&fee!==8388608||fromBlock>blockNumber||blockNumber-fromBlock+1>250)throw Error("Invalid pool key or block interval (maximum 250 blocks)");
 const poolId=keccak256(AbiCoder.defaultAbiCoder().encode(["address","address","uint24","int24","address"],[currency0,currency1,fee,tickSpacing,hooks]));
 const pool={type:"v4_pool_report",currency0,currency1,fee,tickSpacing,hooks,token,poolId,blockNumber};
 return {task:{type:"v4_swap_volume_report",pool,fromBlock},lines:["Task: v4_swap_volume_report","Token: "+token,"Currency 0: "+currency0,"Currency 1: "+currency1,"Fee: "+fee,"Tick spacing: "+tickSpacing,"Hooks: "+hooks,"Pool ID: "+poolId,"From block: "+fromBlock,"To block: "+blockNumber,"Settlement: disabled (research trial only)"]};
}
