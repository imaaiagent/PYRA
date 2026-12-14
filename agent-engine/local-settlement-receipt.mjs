import {getAddress,Interface} from "ethers";
const abi=new Interface(["function pay(uint256,uint256,uint256)","event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
const hashPattern=/^0x[0-9a-f]{64}$/i;
// Read-only reconciliation of an operator-signed transaction submitted outside the server.
// The caller must bind the approval to a persisted, unique attempt before a wallet prompt.
export async function inspectLocalSettlement({provider,approval,hash,attemptBlock,attemptTimestamp,maxGasWei}){
 if(!hashPattern.test(hash||"")||!Number.isSafeInteger(attemptBlock)||attemptBlock<1||!Number.isSafeInteger(attemptTimestamp)||attemptTimestamp<1||typeof maxGasWei!=="bigint"||maxGasWei<=0n||maxGasWei>100000000000000n)throw Error("Invalid local settlement attempt");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const tx=await provider.getTransaction(hash);
 if(!tx)return {status:"not_found",paymentConfirmed:false};
 const expected=abi.encodeFunctionData("pay",[approval.payerAgent,approval.workerAgent,approval.rewardWei]);
 if(tx.hash.toLowerCase()!==hash.toLowerCase()||tx.chainId!==4663n||!tx.to||getAddress(tx.to)!==getAddress(approval.vault)||getAddress(tx.from)!==getAddress(approval.operator)||tx.value!==0n||tx.data!==expected)throw Error("Local transaction binding mismatch");
 const price=tx.maxFeePerGas??tx.gasPrice;
 if(typeof price!=="bigint"||price<=0n||typeof tx.gasLimit!=="bigint"||tx.gasLimit<=0n||price*tx.gasLimit>maxGasWei)throw Error("Local gas cap exceeded");
 const receipt=await provider.getTransactionReceipt(hash);
 if(!receipt)return {status:"pending",paymentConfirmed:false};
 if(receipt.hash.toLowerCase()!==hash.toLowerCase()||receipt.blockNumber<attemptBlock||receipt.blockNumber!==tx.blockNumber||receipt.blockHash!==tx.blockHash||getAddress(receipt.from)!==getAddress(approval.operator)||getAddress(receipt.to)!==getAddress(approval.vault))throw Error("Local receipt binding mismatch");
 const block=await provider.getBlock(receipt.blockNumber);
 if(!block||block.hash!==receipt.blockHash||block.timestamp<attemptTimestamp||block.timestamp>approval.validUntil)throw Error("Local receipt outside authorized canonical window");
 const confirmations=await receipt.confirmations();
 if(!Number.isSafeInteger(confirmations)||confirmations<12)return {status:"pending",paymentConfirmed:false};
 if(receipt.status===0)return {status:"failed",paymentConfirmed:false};
 if(receipt.status!==1)throw Error("Unknown receipt status");
 const matches=receipt.logs.filter(log=>{if(getAddress(log.address)!==getAddress(approval.vault))return false;try{const e=abi.parseLog(log);return e?.name==="NevoPayment"&&e.args[0]===BigInt(approval.payerAgent)&&e.args[1]===BigInt(approval.workerAgent)&&e.args[2]===BigInt(approval.rewardWei);}catch{return false;}});
 if(matches.length!==1)throw Error("Exact payment event required");
 return {status:"confirmed",paymentConfirmed:true,hash:hash.toLowerCase(),confirmations,blockNumber:receipt.blockNumber};
}
