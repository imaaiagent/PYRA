import {test} from "node:test";
import assert from "node:assert/strict";
import {Wallet,Transaction,Interface} from "ethers";
import {validateStoredPayment} from "./payment-store.mjs";
const wallet=Wallet.createRandom();
const abi=new Interface(["function pay(uint256,uint256,uint256)"]);
const base={chainId:99901,nonce:0,to:"0xd22c2f4a5cc681397a37aa29fb8ad0ce23b661dd",value:0n,data:abi.encodeFunctionData("pay",[1,2,100000000000000n]),gasLimit:150000n,gasPrice:1000000000n,type:0};
async function fixture(overrides={}){
 const raw=await wallet.signTransaction({...base,...overrides});
 return {signed_transaction:raw,tx_hash:Transaction.from(raw).hash,operator_address:wallet.address,nonce:0,payer_agent:"1",worker_agent:"2",reward_wei:"100000000000000"};
}
test("valid signed payment accepted without broadcast",async()=>assert.ok(validateStoredPayment(await fixture())));
for(const [name,overrides] of Object.entries({chain:{chainId:1},nonce:{nonce:1},destination:{to:"0x0000000000000000000000000000000000000001"},value:{value:1n},reward:{data:abi.encodeFunctionData("pay",[1,2,1])},recipient:{data:abi.encodeFunctionData("pay",[1,3,100000000000000n])}})){
 test("reject changed "+name,async()=>{const p=await fixture(overrides);assert.throws(()=>validateStoredPayment(p));});
}
test("reject wrong signer",async()=>{const p=await fixture();p.operator_address=Wallet.createRandom().address;assert.throws(()=>validateStoredPayment(p));});
test("reject wrong hash",async()=>{const p=await fixture();p.tx_hash="0x"+"00".repeat(32);assert.throws(()=>validateStoredPayment(p));});
