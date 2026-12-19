// Revalidate an immutable unsigned fee envelope at a new canonical block.
// No wallet signing, journal mutation, provider POST or broadcast.
// Original quote block remains canonical; each stage gets its own fresh
// sample, including current paid-route execution and full native estimate.
import {Transaction,Interface,getAddress,keccak256,toQuantity} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
const route=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]);
const router=new Interface(ROUTER_ABI);
const deny=()=>Error("Fresh fee envelope blocked");
export async function verifyFreshFeeEnvelope({provider,unsigned,observation,binding,expectedVoucherDigest,deadline,approvalExpiresAt,clock=Date.now}={}){
 const tx=Transaction.from(unsigned),wallet=getAddress(binding.gasWallet),now=()=>Math.floor(clock()/1000);
 if(tx.isSigned()||tx.type!==2||tx.chainId!==4663n||getAddress(tx.to)!==getAddress(d.routeAddress)||tx.nonce!==observation.nonce||tx.gasLimit<21000n||tx.maxFeePerGas<=0n||tx.maxPriorityFeePerGas<0n||tx.maxPriorityFeePerGas>tx.maxFeePerGas||!Number.isSafeInteger(deadline)||!Number.isSafeInteger(approvalExpiresAt)||approvalExpiresAt>deadline||now()>=approvalExpiresAt)throw deny();
 const [voucher,sig]=route.decodeFunctionData("settleWithFee",tx.data);
 if(Number(voucher.deadline)!==deadline)throw deny();
 const h=await provider.getBlock("latest");
 const validHead=b=>b?.hash&&Number.isSafeInteger(b.number)&&Number.isSafeInteger(b.timestamp)&&b.number>=observation.block&&b.timestamp>=observation.now&&b.timestamp<=now()+5&&now()-b.timestamp<=15&&b.timestamp<approvalExpiresAt&&typeof b.baseFeePerGas==="bigint"&&b.baseFeePerGas>0n&&b.baseFeePerGas+tx.maxPriorityFeePerGas<=tx.maxFeePerGas;
 if(!validHead(h))throw deny();
 const tag=toQuantity(h.number),call={from:wallet,to:d.routeAddress,data:tx.data,value:toQuantity(tx.value)},voucherCall={to:d.router,data:router.encodeFunctionData("checkVoucher",[voucher,sig])};
 const needed=tx.gasLimit*tx.maxFeePerGas+tx.value;
 const [original,network,routeCode,routerCode,walletCode,latestNonce,pendingNonce,balance,checked,simulation,estimate]=await Promise.all([
  provider.getBlock(observation.block),provider.getNetwork(),provider.getCode(d.routeAddress,h.number),provider.getCode(d.router,h.number),provider.getCode(wallet,h.number),provider.getTransactionCount(wallet,"latest"),provider.getTransactionCount(wallet,"pending"),provider.getBalance(wallet,"pending"),
  provider.send("eth_call",[voucherCall,tag]),provider.send("eth_call",[call,tag]),provider.send("eth_estimateGas",[call,tag])
 ]);
 if(original?.hash!==observation.blockHash||network.chainId!==4663n||keccak256(routeCode)!==d.routeCodeHash||keccak256(routerCode)!==d.routerCodeHash||walletCode!=="0x"||latestNonce!==tx.nonce||pendingNonce!==tx.nonce||balance<needed||router.decodeFunctionResult("checkVoucher",checked)[0]!==expectedVoucherDigest||simulation!=="0x"||typeof estimate!=="string"||!/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(estimate)||estimate.length>66||BigInt(estimate)<21000n||((BigInt(estimate)*120n+99n)/100n)>tx.gasLimit)throw deny();
 const [tip,canonical,nonce,finalBalance,net]=await Promise.all([provider.getBlock("latest"),provider.getBlock(h.number),provider.getTransactionCount(wallet,"pending"),provider.getBalance(wallet,"pending"),provider.getNetwork()]);
 if(!validHead(tip)||tip.number<h.number||tip.timestamp<h.timestamp||tip.timestamp-h.timestamp>15||now()-h.timestamp>15||now()>=approvalExpiresAt||canonical?.hash!==h.hash||nonce!==tx.nonce||finalBalance<needed||net.chainId!==4663n)throw deny();
 return {status:"fresh_fee_envelope_observed",block:h.number,tipBlock:tip.number,gasEstimate:String(BigInt(estimate)),paymentAuthorized:false,broadcast:false};
}
