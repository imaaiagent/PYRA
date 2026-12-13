import test from "node:test";
import assert from "node:assert/strict";
import {ROBINHOOD,robinhoodConfig,verifyRobinhoodDeployment} from "./robinhood-network.mjs";
const a=c=>"0x"+c.repeat(40);
const env={ROBINHOOD_VAULT_ADDRESS:a("1"),ROBINHOOD_VAULT_DEPLOYMENT_BLOCK:"100",ROBINHOOD_V4_POOL_MANAGER:a("2"),ROBINHOOD_V4_STATE_VIEW:a("3")};
test("Robinhood configuration fails closed with missing deployment or active payments",()=>{
 assert.equal(Number(ROBINHOOD.chainIdHex),ROBINHOOD.chainId);
 assert.throws(()=>robinhoodConfig({}),/required/);
 assert.throws(()=>robinhoodConfig({...env,ROBINHOOD_VAULT_ADDRESS:a("0")}),/zero/);
 assert.throws(()=>robinhoodConfig({...env,ROBINHOOD_V4_STATE_VIEW:a("2")}),/distinct/);
 assert.throws(()=>robinhoodConfig({...env,SETTLEMENT_EXECUTION_ENABLED:"true"}),/disabled/);
 assert.equal(robinhoodConfig(env).symbol,"ETH");
});
test("deployment preflight rejects wrong chain and absent bytecode",async()=>{
 const cfg=robinhoodConfig(env),provider={getNetwork:async()=>({chainId:4663n}),getBlockNumber:async()=>120,getCode:async()=>"0x6000"};
 assert.equal((await verifyRobinhoodDeployment(provider,cfg)).contractsPresent,true);
 await assert.rejects(verifyRobinhoodDeployment({...provider,getNetwork:async()=>({chainId:99901n})},cfg),/Wrong Robinhood chain/);
 await assert.rejects(verifyRobinhoodDeployment({...provider,getCode:async()=>"0x"},cfg),/Missing deployed/);
});
