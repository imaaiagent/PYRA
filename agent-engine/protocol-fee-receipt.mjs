import {Contract,Interface,getAddress,keccak256,verifyTypedData,ZeroAddress} from "ethers";
import {ROUTER_ABI,routerTypedData} from "./router-settlement.mjs";
import {VERION_APPROVED_TREASURY,VERION_PROTOCOL_FEE_BPS} from "./protocol-fee-quote.mjs";
const tuple="(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline)";
const routeAbi=new Interface(["function settleWithFee("+tuple+",bytes) payable","function router() view returns(address)","function routerCodeHash() view returns(bytes32)","function TREASURY() view returns(address)","function FEE_BPS() view returns(uint256)","event ProtocolFeePaid(bytes32 indexed jobId,uint256 indexed payer,address indexed treasury,uint256 reward,uint256 fee,bytes32 voucherDigest)"]);
const routerAbi=new Interface(ROUTER_ABI),vaultAbi=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
const addr=x=>{const a=getAddress(x);if(a===ZeroAddress)throw Error("Zero address");return a;};
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const base={paymentAuthorized:false,broadcast:false,accountingUpdated:false,collectionEnabled:false};
// Candidate receipt verifier only. All identity pins and exact-job terms must
// originate from reviewed configuration / durable authorization, not a public
// request or the transaction's own claims. No signing or database writes.
export async function inspectProtocolFeeReceipt({provider,routeAddress,routeCodeHash,routerAddress,routerCodeHash,vaultAddress,verifierAddress,feePayerAddress,job,epoch,deadline,signature,txHash}){
 if(![routeCodeHash,routerCodeHash,txHash].every(hash)||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid revenue receipt target");
 const route=addr(routeAddress),router=addr(routerAddress),vault=addr(vaultAddress),verifier=addr(verifierAddress),feePayer=addr(feePayerAddress);
 if(new Set([route,router,vault]).size!==3)throw Error("Invalid revenue identity");
 const typed=routerTypedData({routerAddress:router,job,epoch,deadline}),m=typed.message;
 if(addr(verifyTypedData(typed.domain,typed.types,m,signature))!==verifier)throw Error("Invalid revenue voucher");
 const fee=BigInt(m.reward)*BigInt(VERION_PROTOCOL_FEE_BPS)/10000n;
 if(fee<=0n)throw Error("Zero protocol fee");
 const [tx,receipt]=await Promise.all([provider.getTransaction(txHash),provider.getTransactionReceipt(txHash)]);
 if(!tx||!receipt)return {...base,status:"receipt_unresolved"};
 if(tx.hash!==txHash||receipt.hash!==txHash||tx.chainId!==4663n||addr(tx.to)!==route||addr(receipt.to)!==route||addr(tx.from)!==feePayer||addr(receipt.from)!==feePayer||tx.value!==fee||tx.data!==routeAbi.encodeFunctionData("settleWithFee",[m,signature])||tx.blockNumber!==receipt.blockNumber||tx.blockHash!==receipt.blockHash)throw Error("Revenue transaction mismatch");
 const block=await provider.getBlock(receipt.blockNumber),head=await provider.getBlock("latest");
 if(!block||!head||!hash(block.hash)||!hash(head.hash)||block.hash!==receipt.blockHash||block.number!==receipt.blockNumber||!Number.isSafeInteger(block.timestamp)||BigInt(block.timestamp)>BigInt(m.deadline)||!Number.isSafeInteger(head.number)||head.number<block.number)throw Error("Invalid canonical revenue block");
 if(head.number-block.number+1<12)return {...base,status:"receipt_unconfirmed"};
 if(receipt.status===0)return {...base,status:"receipt_reverted"};
 if(receipt.status!==1||keccak256(await provider.getCode(route,block.number))!==routeCodeHash||keccak256(await provider.getCode(router,block.number))!==routerCodeHash)throw Error("Revenue code or status mismatch");
 const r=new Contract(route,routeAbi,provider),s=new Contract(router,routerAbi,provider),tag={blockTag:block.number};
 if(addr(await r.router(tag))!==router||await r.routerCodeHash(tag)!==routerCodeHash||addr(await r.TREASURY(tag))!==VERION_APPROVED_TREASURY||await r.FEE_BPS(tag)!==BigInt(VERION_PROTOCOL_FEE_BPS)||addr(await s.vault(tag))!==vault||await s.settled(m.jobId,tag)!==true)throw Error("Revenue contract binding mismatch");
 const events=(abi,address,name)=>receipt.logs.filter(l=>addr(l.address)===address&&l.topics[0]===abi.getEvent(name).topicHash).map(l=>({parsed:abi.parseLog(l),index:l.index}));
 const fees=events(routeAbi,route,"ProtocolFeePaid"),jobs=events(routerAbi,router,"JobSettled"),payments=events(vaultAbi,vault,"NevoPayment");
 if(fees.length!==1||jobs.length!==1||payments.length!==1||events(routerAbi,router,"GasCredited").length!==0)throw Error("Exact revenue and reward events required");
 const f=fees[0].parsed.args,j=jobs[0].parsed.args,p=payments[0].parsed.args;
 if(!Number.isSafeInteger(fees[0].index)||fees[0].index<0||f.jobId!==m.jobId||f.payer!==BigInt(m.payer)||addr(f.treasury)!==VERION_APPROVED_TREASURY||f.reward!==BigInt(m.reward)||f.fee!==fee||f.voucherDigest!==typed.digest||j.jobId!==m.jobId||j.payer!==BigInt(m.payer)||j.worker!==BigInt(m.worker)||j.reward!==BigInt(m.reward)||j.evidenceDigest!==m.evidenceDigest||j.epoch!==BigInt(m.epoch)||j.voucherDigest!==typed.digest||p[0]!==j.payer||p[1]!==j.worker||p[2]!==j.reward)throw Error("Revenue event mismatch");
 if((await provider.getBlock(block.number))?.hash!==block.hash||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Revenue block changed");
 return {...base,status:"protocol_fee_receipt_observed",chainId:4663,jobId:job.id,txHash,eventIndex:fees[0].index,blockNumber:block.number,blockHash:block.hash,source:"platform_fee",treasuryAddress:VERION_APPROVED_TREASURY,amountWei:String(fee),rewardWei:String(m.reward),feePayerAddress:feePayer,receiptVerified:true};
}
