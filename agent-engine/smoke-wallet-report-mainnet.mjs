import {PacedProvider} from "./smoke-paced-rpc.mjs";
import assert from "node:assert/strict";
import {executeJob} from "./worker.mjs";
import {verifyWalletBalanceReport} from "./wallet-balance-report.mjs";
// Read-only mainnet smoke: use the public vault contract, not personal wallets.
// No signer, database, credentials, approval, or transaction.
const rpc="https://rpc.elysium.kinetiq.xyz";
const address="0xd22c2f4a5cc681397a37aa29fb8ad0ce23b661dd";
const worker=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
const verifier=new PacedProvider(rpc,undefined,{cacheTimeout:-1,batchMaxCount:1});
try{
 assert.equal((await worker.getNetwork()).chainId,99901n);
 assert.notEqual(await worker.getCode(address),"0x","Vault contract must exist");
 const latest=await worker.getBlockNumber();
 for(const distance of [16,128]){
  const task={type:"wallet_balance_report",address,fromBlock:latest-distance-32,toBlock:latest-16};
  const output=await executeJob(task,worker);
  const evidence=await verifyWalletBalanceReport(task,output,verifier);
  assert.equal(evidence.state,"evidence_verified");
  assert.equal(evidence.resultDigest,output.digest);
  assert.equal(output.paymentAuthorized,false);
  assert.equal(evidence.paymentAuthorized,false);
  assert.equal(BigInt(output.result.netChangeWei),BigInt(output.result.endBalanceWei)-BigInt(output.result.startBalanceWei));
  await assert.rejects(verifyWalletBalanceReport(task,{...output,digest:"0".repeat(64)},verifier),/evidence mismatch/);
  console.log("PASS mainnet historical wallet report",JSON.stringify({chainId:99901,fromBlock:task.fromBlock,toBlock:task.toBlock,fromBlockHash:output.result.fromBlockHash,toBlockHash:output.result.toBlockHash,startBalanceWei:output.result.startBalanceWei,endBalanceWei:output.result.endBalanceWei,netChangeWei:output.result.netChangeWei,digest:output.digest,paymentAuthorized:false}));
 }
}finally{worker.destroy();verifier.destroy();}
