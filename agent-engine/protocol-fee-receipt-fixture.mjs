import {Interface,keccak256,Wallet} from "ethers";
import {ROUTER_ABI,routerTypedData} from "./router-settlement.mjs";
import {VERION_APPROVED_TREASURY} from "./protocol-fee-quote.mjs";
const router="0x"+"11".repeat(20),vault="0x"+"22".repeat(20),code="0x6000";
export async function protocolReceiptFixture(){
 const route="0x"+"33".repeat(20),feePayer="0x"+"44".repeat(20),signer=Wallet.createRandom(),job={id:"81000000-0000-4000-8000-000000000001",payer_agent:"2",worker_agent:"1",reward_wei:"10000000000000",result_digest:"ab".repeat(32)};
 const epoch="3",deadline=1100,typed=routerTypedData({routerAddress:router,job,epoch,deadline}),m=typed.message;
 const signature=await signer.signTypedData(typed.domain,typed.types,m),fee=20000000000n,txHash="0x"+"12".repeat(32),blockHash="0x"+"34".repeat(32),headHash="0x"+"56".repeat(32);
 const tuple="(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline)";
 const feeAbi=new Interface(["function settleWithFee("+tuple+",bytes) payable","function router() view returns(address)","function routerCodeHash() view returns(bytes32)","function TREASURY() view returns(address)","function FEE_BPS() view returns(uint256)","event ProtocolFeePaid(bytes32 indexed jobId,uint256 indexed payer,address indexed treasury,uint256 reward,uint256 fee,bytes32 voucherDigest)"]),rAbi=new Interface(ROUTER_ABI),vAbi=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
 const log=(abi,address,name,args,index)=>({...abi.encodeEventLog(abi.getEvent(name),args),address,index});
 const feeLog=log(feeAbi,route,"ProtocolFeePaid",[m.jobId,m.payer,VERION_APPROVED_TREASURY,m.reward,fee,typed.digest],2);
 const paymentLog=log(vAbi,vault,"NevoPayment",[m.payer,m.worker,m.reward],0),jobLog=log(rAbi,router,"JobSettled",[m.jobId,m.payer,m.worker,m.reward,m.evidenceDigest,m.epoch,typed.digest],1);
 const tx={hash:txHash,chainId:4663n,to:route,from:feePayer,value:fee,data:feeAbi.encodeFunctionData("settleWithFee",[m,signature]),blockNumber:10,blockHash},receipt={hash:txHash,to:route,from:feePayer,blockNumber:10,blockHash,status:1,logs:[paymentLog,jobLog,feeLog]};
 const state={head:30,tx,receipt,code,treasury:VERION_APPROVED_TREASURY};
 const provider={getNetwork:async()=>({chainId:4663n}),getTransaction:async()=>state.tx,getTransactionReceipt:async()=>state.receipt,getBlock:async n=>n==="latest"||n===state.head?{number:state.head,hash:headHash,timestamp:1050}:{number:10,hash:blockHash,timestamp:1000},getCode:async()=>state.code,call:async tx=>{
 const abi=tx.to===route?feeAbi:rAbi,parsed=abi.parseTransaction({data:tx.data});
 const values={router:[router],routerCodeHash:[keccak256(code)],TREASURY:[state.treasury],FEE_BPS:[20n],vault:[vault],settled:[true]};
 return abi.encodeFunctionResult(parsed.name,values[parsed.name]);
 }};
 const args={provider,routeAddress:route,routeCodeHash:keccak256(code),routerAddress:router,routerCodeHash:keccak256(code),vaultAddress:vault,verifierAddress:signer.address,feePayerAddress:feePayer,job,epoch,deadline,signature,txHash};
 return {args,state,fee,txHash,blockHash,receipt,tx,paymentLog,jobLog,feeLog,feeAbi,log,m,typed,route,router,vault,code};
}
