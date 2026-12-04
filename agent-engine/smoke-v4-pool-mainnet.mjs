import assert from "node:assert/strict";
import {PacedProvider} from "./smoke-paced-rpc.mjs";
import {readV4State} from "./v4-pool-report.mjs";
// Publicly indexed MONTRA/USDC V4 pool ID, not proof of Montra registry membership.
// https://www.geckoterminal.com/elysium/pools/0xabfd78975d69a01f38f172b3a7f26c7fc86a9dd4b29558d280e2b091cbb4a2e8
const poolId="0xabfd78975d69a01f38f172b3a7f26c7fc86a9dd4b29558d280e2b091cbb4a2e8";
const rpc="https://rpc.elysium.kinetiq.xyz";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 const blockNumber=await worker.getBlockNumber()-16;
 const state=await readV4State(poolId,blockNumber,worker);
 assert.deepEqual(await readV4State(poolId,blockNumber,verifier),state);
 assert.equal(state.chainId,99901);
 assert.ok(BigInt(state.sqrtPriceX96)>0n);
 assert.ok(BigInt(state.activeLiquidityRaw)>0n,"No active liquidity in sample");
 console.log("PASS mainnet V4 raw state",JSON.stringify({...state,paymentAuthorized:false,scope:"raw state only; no verified currency key or USD price"}));
}finally{worker.destroy();verifier.destroy();}
