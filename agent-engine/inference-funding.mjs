import {getAddress,verifyMessage,ZeroAddress} from "ethers";
const hash=v=>{if(typeof v!=="string"||!/^0x[0-9a-f]{64}$/i.test(v))throw Error("Invalid transaction hash");return v.toLowerCase();};
const address=v=>{const a=getAddress(v).toLowerCase();if(a===ZeroAddress)throw Error("Invalid funding address");return a;};
const uint=v=>{if(typeof v!=="string"||!/^[1-9][0-9]{0,77}$/.test(v)||BigInt(v)>=2n**256n)throw Error("Invalid agent");return v;};
export function fundingMessage({agentId,txHash,recipient}){
 return ["NEVOCOPS inference credit claim","Chain: 99901","Agent: "+uint(agentId),"Transaction: "+hash(txHash),"Recipient: "+address(recipient)].join("\n");
}
// Verify a direct native-token deposit; no credit or transaction is issued here.
export async function verifyFunding({provider,vault,agentId,txHash,signature,recipient,minConfirmations=12}){
 uint(agentId);txHash=hash(txHash);recipient=address(recipient);
 if(!Number.isSafeInteger(minConfirmations)||minConfirmations<12)throw Error("Insufficient confirmation policy");
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const [tx,receipt,head]=await Promise.all([provider.getTransaction(txHash),provider.getTransactionReceipt(txHash),provider.getBlockNumber()]);
 if(!tx||!receipt||receipt.status!==1||tx.chainId!==99901n||hash(tx.hash)!==txHash||hash(receipt.hash)!==txHash||tx.blockNumber!==receipt.blockNumber||hash(tx.blockHash)!==hash(receipt.blockHash))throw Error("Unconfirmed deposit");
 if(!Number.isSafeInteger(receipt.blockNumber)||receipt.blockNumber<1||head-receipt.blockNumber+1<minConfirmations)throw Error("Deposit awaiting confirmations");
 if(!tx.to||!receipt.to||address(tx.to)!==recipient||address(receipt.to)!==recipient||tx.data!=="0x"||typeof tx.value!=="bigint"||tx.value<=0n||tx.value>=2n**256n)throw Error("Not a qualifying direct deposit");
 const block=await provider.getBlock(receipt.blockNumber);
 if(!block?.hash||hash(block.hash)!==hash(receipt.blockHash))throw Error("Deposit block changed");
 const sender=address(tx.from);
 if(address(receipt.from)!==sender||sender===recipient||address(verifyMessage(fundingMessage({agentId,txHash,recipient}),signature))!==sender)throw Error("Sender signature required");
 const [historical,current,code]=await Promise.all([vault.agents(agentId,{blockTag:receipt.blockNumber}),vault.agents(agentId),provider.getCode(recipient,receipt.blockNumber)]);
 if(code!=="0x")throw Error("Funding recipient must be a dedicated externally owned account");
 if(address(historical.owner)!==sender||address(current.owner)!==sender)throw Error("Agent ownership mismatch");
 return {chainId:99901,agentId,txHash,sender,recipient,amountWei:tx.value.toString(),blockNumber:receipt.blockNumber,blockHash:hash(block.hash)};
}
