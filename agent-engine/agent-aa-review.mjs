import {Contract,getAddress,keccak256,ZeroAddress} from "ethers";
import {ENTRYPOINT_V08} from "./agent-aa-preflight.mjs";
import {packSelfFundedOperation,estimateAgentOperation} from "./agent-aa-bundler.mjs";
import {bindAgentOperation} from "./agent-aa-journal.mjs";
const addr=x=>getAddress(x).toLowerCase();
const hash=x=>{if(typeof x!=="string"||!/^0x[0-9a-f]{64}$/i.test(x))throw Error("Missing reviewed runtime hash");return x.toLowerCase();};
const accountAbi=["function owner() view returns(address)","function entryPoint() view returns(address)","function session() view returns(address key,address router,bytes32 routerHash,uint256 payer,uint256 maxReward,uint256 remainingReward,uint256 maxGas,uint256 remainingGas,uint48 expiresAt,uint256 epoch)","function allowedRecipient(uint256,uint256) view returns(bool)","function reservedJob(bytes32) view returns(bool)"];
const routerAbi=["function vault() view returns(address)","function policy(uint256) view returns(tuple(address owner,tuple(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256 epoch,uint256 spentTotal,uint256 spentToday,uint256 day))","function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function checkVoucher((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) view returns(bytes32)"];
const epAbi=["function getNonce(address,uint192) view returns(uint256)","function balanceOf(address) view returns(uint256)","function getUserOpHash((address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,bytes signature)) view returns(bytes32)"];
export function assertSessionAdmission({session,policy,gasPolicy,now,voucher,router,routerHash,owner,allowed,reserved,maximumGasWei}){
 const reward=BigInt(voucher.reward),fee=BigInt(maximumGasWei),deadline=BigInt(voucher.deadline);
 if(addr(session.key)===ZeroAddress||addr(session.key)===addr(owner)||addr(session.router)!==addr(router)||session.routerHash!==hash(routerHash)||session.payer!==BigInt(voucher.payer)||addr(policy.owner)!==addr(owner)||policy.epoch!==BigInt(voucher.epoch)||deadline<=BigInt(now)||deadline>=session.expiresAt||deadline>=policy.terms.expiresAt||!allowed||reserved||addr(gasPolicy.relayer)!==ZeroAddress)throw Error("Current session or router policy denied");
 if(reward<=0n||reward>session.maxReward||reward>session.remainingReward||fee<=0n||fee>session.maxGas||fee>session.remainingGas)throw Error("Current session budget denied");
}
export async function reviewAgentOperation({provider,bundler,intent,operation,account,factory,accountCodeHash,factoryCodeHash,entryPointCodeHash,vaultCodeHash,ownerGasCapWei}){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong network");
 const packed=packSelfFundedOperation(operation),m=intent.typed?.message;
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.number)||!Number.isSafeInteger(head.timestamp))throw Error("Canonical head missing");
 const at={blockTag:head.number},router=addr(intent.router_address),vault=addr(intent.vault_address),owner=addr(intent.owner);
 account=addr(account);factory=addr(factory);
 for(const [address,pin] of [[account,accountCodeHash],[factory,factoryCodeHash],[ENTRYPOINT_V08,entryPointCodeHash],[router,intent.router_code_hash],[vault,vaultCodeHash]]){
  const code=await provider.getCode(address,head.number);if(code==="0x"||keccak256(code)!==hash(pin))throw Error("Runtime identity mismatch");
 }
 const a=new Contract(account,accountAbi,provider),r=new Contract(router,routerAbi,provider),ep=new Contract(ENTRYPOINT_V08,epAbi,provider),f=new Contract(factory,["function predict(address,uint256) view returns(address)","function entryPoint() view returns(address)"],provider);
 const [actualOwner,entry,predicted,factoryEntry,boundVault,session,policy,gasPolicy,nonce,digest,balance,deposit]=await Promise.all([a.owner(at),a.entryPoint(at),f.predict(owner,m.payer,at),f.entryPoint(at),r.vault(at),a.session(at),r.policy(m.payer,at),r.gasPolicies(m.payer,at),ep.getNonce(account,packed.nonce>>64n,at),ep.getUserOpHash(packed,at),provider.getBalance(account,head.number),ep.balanceOf(account,at)]);
 if(addr(actualOwner)!==owner||addr(entry)!==ENTRYPOINT_V08||addr(factoryEntry)!==ENTRYPOINT_V08||addr(predicted)!==account||addr(boundVault)!==vault||nonce!==packed.nonce)throw Error("Account identity or nonce mismatch");
 const maximumGasWei=(BigInt(operation.callGasLimit)+BigInt(operation.verificationGasLimit)+BigInt(operation.preVerificationGas))*BigInt(operation.maxFeePerGas);
 const [allowed,reserved,voucherDigest]=await Promise.all([a.allowedRecipient(session.epoch,m.worker,at),a.reservedJob(m.jobId,at),r.checkVoucher(m,intent.signature,at)]);
 if(voucherDigest!==intent.voucher_digest)throw Error("Voucher simulation mismatch");
 assertSessionAdmission({session,policy,gasPolicy,now:head.timestamp,voucher:m,router,routerHash:intent.router_code_hash,owner,allowed,reserved,maximumGasWei});
 const review={userOpHash:digest,account,sessionKey:session.key,sessionEpoch:session.epoch,verifier:policy.terms.verifier,maximumGasWei};
 bindAgentOperation({...review,intent,operation});
 const estimate=await estimateAgentOperation({bundler,operation,funding:{accountBalanceWei:balance,entryPointDepositWei:deposit,ownerGasCapWei:BigInt(ownerGasCapWei)}});
 if(estimate.status!=="prefund_estimate_covered"||estimate.maximumPrefundWei!==maximumGasWei)throw Error("Agent prefund unavailable");
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Chain changed");
 return {...review,paymentAuthorized:false,broadcast:false};
}
