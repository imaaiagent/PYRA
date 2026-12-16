import {Contract,Interface,getAddress,keccak256,ZeroAddress} from "ethers";
import {VAULT_ABI} from "./elysium-mainnet.js";
const addr=x=>getAddress(x).toLowerCase();
const abi=new Interface(["function vault() view returns(address)","function policy(uint256) view returns(tuple(address owner,tuple(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256 epoch,uint256 spentTotal,uint256 spentToday,uint256 day))","function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function gasBalances(uint256) view returns(uint256)","function revoke(uint256 payer)","function withdrawGas(uint256 payer,uint256 amount)","event GasWithdrawn(uint256 indexed payer,address indexed owner,uint256 amount)","event PolicyRevoked(uint256 indexed payer,uint256 indexed epoch)"]);
const zero=addr(ZeroAddress);
export function buildLegacyGasRevocation({agentId,owner,router,vault,gasWallet,codeHash,epoch,relayer,bounty,escrow,policyOwner,operator}){
 if(agentId!=="2"||!/^0x[0-9a-f]{64}$/.test(codeHash||"")||[owner,router,vault,gasWallet].map(addr).includes(zero)||new Set([owner,router,vault,gasWallet].map(addr)).size!==4||addr(policyOwner)!==addr(owner)||addr(operator)!==addr(router)||typeof epoch!=="bigint"||epoch<1n||typeof bounty!=="bigint"||bounty<=0n||typeof escrow!=="bigint"||escrow<0n||addr(relayer)===zero)throw Error("Legacy policy not eligible");
 return {agentId,owner:addr(owner),router:addr(router),vault:addr(vault),gasWallet:addr(gasWallet),codeHash,epoch:String(epoch),relayer:addr(relayer),bountyWei:String(bounty),escrowWei:String(escrow),transaction:{to:addr(router),value:"0x0",data:abi.encodeFunctionData("revoke",[agentId])},paymentAuthorized:false};
}
export async function inspectLegacyGasRevocation({provider,agentId,owner,router,vault,gasWallet,codeHash,contractFactory=(a,b)=>new Contract(a,b,provider)}){
 if((await provider.getNetwork()).chainId!==4663n||agentId!=="2")throw Error("Wrong network or agent");
 const head=await provider.getBlock("latest");if(!head?.hash)throw Error("Chain unavailable");const at={blockTag:head.number};
 const r=contractFactory(router,abi),v=contractFactory(vault,VAULT_ABI);
 if(keccak256(await provider.getCode(router,head.number))!==codeHash||addr(await r.vault(at))!==addr(vault)||await provider.getCode(gasWallet,head.number)!=="0x")throw Error("Contract identity changed");
 const [a,p,g,escrow]=await Promise.all([v.agents(agentId,at),r.policy(agentId,at),r.gasPolicies(agentId,at),r.gasBalances(agentId,at)]);
 if(addr(a.owner)!==addr(owner)||addr(a.operator)!==addr(router)||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Owner or operator changed");
 if(g.bounty===0n&&addr(g.relayer)===zero){return {status:"legacy_gas_disabled",policyRevoked:addr(p.owner)===zero,escrowWei:String(escrow),epoch:String(p.epoch),paymentAuthorized:false};}
 const plan=buildLegacyGasRevocation({agentId,owner,router,vault,gasWallet,codeHash,epoch:p.epoch,relayer:g.relayer,bounty:g.bounty,escrow,policyOwner:p.owner,operator:a.operator});
 return {status:"review_available",...plan};
}
export function verifyRevocationEvent({plan,receipt,actual}){
 if(receipt?.status!==1||actual?.chainId!==4663n||addr(actual.from)!==plan.owner||addr(actual.to)!==plan.router||actual.value!==0n||actual.data!==plan.transaction.data)throw Error("Transaction mismatch");
 const matches=receipt.logs.filter(l=>addr(l.address)===plan.router).flatMap(l=>{try{const e=abi.parseLog(l);return e?.name==="PolicyRevoked"?[e.args]:[];}catch{return [];}});
 if(matches.length!==1||matches[0].payer!==BigInt(plan.agentId)||matches[0].epoch!==BigInt(plan.epoch)+1n)throw Error("Revocation event mismatch");
}
export async function confirmLegacyRevocation({provider,plan,hash}){
 if(!/^0x[0-9a-f]{64}$/i.test(hash))throw Error("Invalid transaction hash");
 const receipt=await provider.getTransactionReceipt(hash),actual=await provider.getTransaction(hash);
 if(!receipt||receipt.hash.toLowerCase()!==hash.toLowerCase()||actual?.hash?.toLowerCase()!==hash.toLowerCase()||(await provider.getBlockNumber())-receipt.blockNumber+1<12||(await provider.getBlock(receipt.blockNumber))?.hash!==receipt.blockHash||keccak256(await provider.getCode(plan.router,receipt.blockNumber))!==plan.codeHash)throw Error("Receipt not canonical");
 verifyRevocationEvent({plan,receipt,actual});
 const after=await inspectLegacyGasRevocation({provider,...plan});
 if(after.status!=="legacy_gas_disabled"||!after.policyRevoked||BigInt(after.epoch)!==BigInt(plan.epoch)+1n)throw Error("Policy state changed; review manually");
 return after;
}

// Owner-only recovery of existing escrow, never a new deposit or payment.
// Restrict recovery to a disabled legacy gas policy and pinned router.
export async function inspectLegacyEscrowWithdrawal(args){
 const {provider,agentId,owner,router,vault,gasWallet,codeHash}=args;
 const before=await inspectLegacyGasRevocation(args);
 if(before.status!=="legacy_gas_disabled")throw Error("Disable old gas policy first");
 const amount=BigInt(before.escrowWei);
 if(amount<=0n)return {status:"no_escrow",paymentAuthorized:false};
 const transaction={to:addr(router),value:"0x0",data:abi.encodeFunctionData("withdrawGas",[agentId,amount])};
 const [gas,fee]=await Promise.all([provider.estimateGas({...transaction,from:addr(owner)}),provider.getFeeData()]);
 if(typeof gas!=="bigint"||gas<=0n||typeof fee.maxFeePerGas!=="bigint"||fee.maxFeePerGas<=0n)throw Error("Network fee unavailable");
 const expected=typeof fee.gasPrice==="bigint"&&fee.gasPrice>0n?gas*fee.gasPrice:null,ceiling=gas*fee.maxFeePerGas;
 return {status:"withdrawal_available",agentId,owner:addr(owner),router:addr(router),vault:addr(vault),gasWallet:addr(gasWallet),codeHash,epoch:before.epoch,amountWei:String(amount),gasEstimate:String(gas),gasPriceWei:expected===null?null:String(fee.gasPrice),suggestedMaxFeePerGasWei:String(fee.maxFeePerGas),estimatedFeeWei:expected===null?null:String(expected),suggestedFeeEnvelopeWei:String(ceiling),economical:expected!==null&&expected<amount&&ceiling<amount,transaction,paymentAuthorized:false};
}
export function verifyEscrowWithdrawalEvent({plan,receipt,actual}){
 if(receipt?.status!==1||actual?.chainId!==4663n||addr(actual.from)!==plan.owner||addr(actual.to)!==plan.router||actual.value!==0n||actual.data!==plan.transaction.data||
 plan.transaction.data!==abi.encodeFunctionData("withdrawGas",[plan.agentId,BigInt(plan.amountWei)]))throw Error("Withdrawal transaction mismatch");
 const matches=receipt.logs.filter(l=>addr(l.address)===plan.router).flatMap(l=>{try{const e=abi.parseLog(l);return e?.name==="GasWithdrawn"?[e.args]:[];}catch{return [];}});
 if(matches.length!==1||matches[0].payer!==BigInt(plan.agentId)||addr(matches[0].owner)!==plan.owner||matches[0].amount!==BigInt(plan.amountWei))throw Error("Withdrawal event mismatch");
}
export async function confirmLegacyEscrowWithdrawal({provider,plan,hash}){
 if(!/^0x[0-9a-f]{64}$/i.test(hash))throw Error("Invalid transaction hash");
 const [receipt,actual]=await Promise.all([provider.getTransactionReceipt(hash),provider.getTransaction(hash)]);
 if(!receipt||receipt.hash.toLowerCase()!==hash.toLowerCase()||actual?.hash?.toLowerCase()!==hash.toLowerCase()||actual.blockHash!==receipt.blockHash||(await provider.getBlockNumber())-receipt.blockNumber+1<12||(await provider.getBlock(receipt.blockNumber))?.hash!==receipt.blockHash||keccak256(await provider.getCode(plan.router,receipt.blockNumber))!==plan.codeHash)throw Error("Withdrawal receipt not canonical");
 verifyEscrowWithdrawalEvent({plan,receipt,actual});
 const after=await inspectLegacyGasRevocation({provider,...plan});
 return {status:"withdrawal_confirmed",amountWei:plan.amountWei,remainingEscrowWei:after.escrowWei,paymentAuthorized:false};
}
