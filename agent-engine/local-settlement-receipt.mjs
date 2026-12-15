import {getAddress,Interface,AbiCoder,solidityPacked,id} from "ethers";
const abi=new Interface(["function pay(uint256,uint256,uint256)","event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
// MetaMask Smart Accounts Kit 2.0, Delegation Framework 1.3 deployment.
// https://docs.metamask.com/smart-accounts-kit/changelog/2.0.0
const manager=getAddress("0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3");
const delegationABI=new Interface(["function redeemDelegations(bytes[] permissionContexts,bytes32[] modes,bytes[] executionCallDatas)"]);
const redeemedTopic=id("RedeemedDelegation(address,address,(address,address,bytes32,(address,bytes,bytes)[],uint256,bytes))");
const coder=AbiCoder.defaultAbiCoder();
function isExactDelegatedCall(tx,approval,expected){
 if(getAddress(tx.to)!==manager)return false;
 try{
 const args=delegationABI.decodeFunctionData("redeemDelegations",tx.data);
 if(args.permissionContexts.length!==1||args.modes.length!==1||args.executionCallDatas.length!==1)return false;
 const mode=args.modes[0].toLowerCase(),execution=args.executionCallDatas[0].toLowerCase();
 if(mode==="0x"+"00".repeat(32))return execution===solidityPacked(["address","uint256","bytes"],[approval.vault,0n,expected]).toLowerCase();
 if(mode==="0x01"+"00".repeat(31)){
 const [batch]=coder.decode(["tuple(address target,uint256 value,bytes callData)[]"],execution);
 return batch.length===1&&getAddress(batch[0].target)===getAddress(approval.vault)&&batch[0].value===0n&&batch[0].callData===expected&&coder.encode(["tuple(address target,uint256 value,bytes callData)[]"],[batch]).toLowerCase()===execution;
 }
 return false;
 }catch{return false;}
}
const hashPattern=/^0x[0-9a-f]{64}$/i;
// Read-only reconciliation of an operator-signed transaction submitted outside the server.
// The caller must bind the approval to a persisted, unique attempt before a wallet prompt.
export async function inspectLocalSettlement({provider,approval,hash,attemptBlock,attemptTimestamp,maxGasWei}){
 if(!hashPattern.test(hash||"")||!Number.isSafeInteger(attemptBlock)||attemptBlock<1||!Number.isSafeInteger(attemptTimestamp)||attemptTimestamp<1||typeof maxGasWei!=="bigint"||maxGasWei<=0n||maxGasWei>100000000000000n)throw Error("Invalid local settlement attempt");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const tx=await provider.getTransaction(hash);
 if(!tx)return {status:"not_found",paymentConfirmed:false};
 const expected=abi.encodeFunctionData("pay",[approval.payerAgent,approval.workerAgent,approval.rewardWei]);
 if(tx.hash.toLowerCase()!==hash.toLowerCase()||tx.chainId!==4663n||!tx.to||getAddress(tx.from)!==getAddress(approval.operator)||tx.value!==0n)throw Error("Local transaction binding mismatch");
 const direct=getAddress(tx.to)===getAddress(approval.vault)&&tx.data===expected;
 const delegated=!direct&&isExactDelegatedCall(tx,approval,expected);
 if(!direct&&!delegated)throw Error("Local transaction binding mismatch");
 const price=tx.maxFeePerGas??tx.gasPrice;
 if(typeof price!=="bigint"||price<=0n||typeof tx.gasLimit!=="bigint"||tx.gasLimit<=0n||price*tx.gasLimit>maxGasWei)throw Error("Local gas cap exceeded");
 const receipt=await provider.getTransactionReceipt(hash);
 if(!receipt)return {status:"pending",paymentConfirmed:false};
 if(receipt.hash.toLowerCase()!==hash.toLowerCase()||receipt.blockNumber<attemptBlock||receipt.blockNumber!==tx.blockNumber||receipt.blockHash!==tx.blockHash||getAddress(receipt.from)!==getAddress(approval.operator)||getAddress(receipt.to)!==getAddress(tx.to))throw Error("Local receipt binding mismatch");
 const block=await provider.getBlock(receipt.blockNumber);
 if(!block||block.hash!==receipt.blockHash||block.timestamp<attemptTimestamp||block.timestamp>approval.validUntil)throw Error("Local receipt outside authorized canonical window");
 const confirmations=await receipt.confirmations();
 if(!Number.isSafeInteger(confirmations)||confirmations<12)return {status:"pending",paymentConfirmed:false};
 if(receipt.status===0)return {status:"failed",paymentConfirmed:false};
 if(receipt.status!==1)throw Error("Unknown receipt status");
 const matches=receipt.logs.filter(log=>{if(getAddress(log.address)!==getAddress(approval.vault))return false;try{const e=abi.parseLog(log);return e?.name==="NevoPayment"&&e.args[0]===BigInt(approval.payerAgent)&&e.args[1]===BigInt(approval.workerAgent)&&e.args[2]===BigInt(approval.rewardWei);}catch{return false;}});
 if(matches.length!==1)throw Error("Exact payment event required");
 if(delegated){
 const allPayments=receipt.logs.filter(log=>getAddress(log.address)===getAddress(approval.vault)&&log.topics[0]?.toLowerCase()===abi.getEvent("NevoPayment").topicHash.toLowerCase());
 const operatorTopic="0x"+approval.operator.slice(2).toLowerCase().padStart(64,"0");
 const redemptions=receipt.logs.filter(log=>getAddress(log.address)===manager&&log.topics[0]?.toLowerCase()===redeemedTopic.toLowerCase());
 if(allPayments.length!==1||redemptions.length!==1||redemptions[0].topics.length!==3||redemptions[0].topics[1].toLowerCase()!==operatorTopic||redemptions[0].topics[2].toLowerCase()!==operatorTopic)throw Error("Local transaction binding mismatch");
 }
 return {status:"confirmed",paymentConfirmed:true,hash:hash.toLowerCase(),confirmations,blockNumber:receipt.blockNumber};
}
