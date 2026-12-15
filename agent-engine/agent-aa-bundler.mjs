import {Contract,Interface,getAddress,keccak256,ZeroAddress,toBeHex,zeroPadValue} from "ethers";
import {ENTRYPOINT_V08,assessSelfFundedUserOp} from "./agent-aa-preflight.mjs";
const addr=x=>getAddress(x).toLowerCase();
const hash=x=>{if(typeof x!=="string"||!/^0x[0-9a-f]{64}$/i.test(x))throw Error("Invalid hash");return x.toLowerCase();};
const quantity=x=>{if(typeof x!=="string"||!/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x))throw Error("Invalid quantity");return BigInt(x);};
const hex=x=>{if(typeof x!=="string"||!/^0x(?:[0-9a-f]{2})*$/i.test(x))throw Error("Invalid bytes");return x.toLowerCase();};
const pack=(a,b)=>{if(a>=2n**128n||b>=2n**128n)throw Error("Packed limit overflow");return zeroPadValue(toBeHex((a<<128n)|b),32);};
const ABI=["function getUserOpHash((address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,bytes signature)) view returns(bytes32)","event UserOperationEvent(bytes32 indexed userOpHash,address indexed sender,address indexed paymaster,uint256 nonce,bool success,uint256 actualGasCost,uint256 actualGasUsed)","event BeforeExecution()"];
const epInterface=new Interface(ABI);
const routerInterface=new Interface(["event JobSettled(bytes32 indexed jobId,uint256 indexed payer,uint256 indexed worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,bytes32 voucherDigest)"]);
const vaultInterface=new Interface(["event NevoPayment(uint256 indexed from,uint256 indexed to,uint256 amount)"]);
export function packSelfFundedOperation(op){
 const keys=["sender","nonce","callData","callGasLimit","verificationGasLimit","preVerificationGas","maxFeePerGas","maxPriorityFeePerGas","signature"];
 if(Object.keys(op).some(k=>!keys.includes(k))||keys.some(k=>!(k in op)))throw Error("Unsupported operation fields");
 if(addr(op.sender)===ZeroAddress||quantity(op.maxPriorityFeePerGas)>quantity(op.maxFeePerGas))throw Error("Invalid operation");
 return {sender:addr(op.sender),nonce:quantity(op.nonce),initCode:"0x",callData:hex(op.callData),accountGasLimits:pack(quantity(op.verificationGasLimit),quantity(op.callGasLimit)),preVerificationGas:quantity(op.preVerificationGas),gasFees:pack(quantity(op.maxPriorityFeePerGas),quantity(op.maxFeePerGas)),paymasterAndData:"0x",signature:hex(op.signature)};
}
export async function estimateAgentOperation({bundler,operation,entryPoint=ENTRYPOINT_V08,funding}){
 packSelfFundedOperation(operation);
 if(addr(entryPoint)!==ENTRYPOINT_V08||quantity(await bundler.send("eth_chainId",[]))!==4663n)throw Error("Bundler network mismatch");
 const points=await bundler.send("eth_supportedEntryPoints",[]);
 if(!Array.isArray(points)||!points.some(x=>addr(x)===ENTRYPOINT_V08))throw Error("EntryPoint unsupported");
 const estimate=await bundler.send("eth_estimateUserOperationGas",[operation,entryPoint]);
 return {...assessSelfFundedUserOp({operation,estimate,...funding}),estimate,paymentAuthorized:false,broadcast:false};
}
const parse=(abi,l)=>{try{return abi.parseLog(l);}catch{return null;}};
export function inspectOperationEvents({logs,entryPoint,router,vault,expected}){
 let begin=-1,match=null;
 for(let i=0;i<logs.length;i++){
  const l=logs[i];if(addr(l.address)!==addr(entryPoint))continue;
  const e=parse(epInterface,l);
  if(e?.name==="BeforeExecution"){begin=i;continue;}
  if(e?.name!=="UserOperationEvent")continue;
  if(e.args.userOpHash.toLowerCase()===hash(expected.userOpHash)){
   if(match||begin<0)throw Error("Ambiguous operation event");
   match={event:e.args,scope:logs.slice(begin+1,i)};
  }
  begin=i;
 }
 if(!match)throw Error("Operation event missing");
 const e=match.event;
 if(addr(e.sender)!==addr(expected.sender)||addr(e.paymaster)!==ZeroAddress||e.nonce!==quantity(expected.nonce)||e.actualGasCost>BigInt(expected.maximumGasWei))throw Error("Operation identity or gas mismatch");
 const events=(address,abi,name)=>match.scope.filter(l=>addr(l.address)===addr(address)).map(l=>parse(abi,l)).filter(x=>x?.name===name).map(x=>x.args);
 const jobs=events(router,routerInterface,"JobSettled"),payments=events(vault,vaultInterface,"NevoPayment");
 if(!e.success){if(jobs.length||payments.length)throw Error("Failed operation contains settlement");return {status:"execution_failed",actualGasCostWei:String(e.actualGasCost),paymentConfirmed:false};}
 if(jobs.length!==1||payments.length!==1)throw Error("Settlement events missing or ambiguous");
 const j=jobs[0],p=payments[0];
 if(j.jobId!==hash(expected.jobId)||j.payer!==BigInt(expected.payer)||j.worker!==BigInt(expected.worker)||j.reward!==BigInt(expected.rewardWei)||j.evidenceDigest!==hash(expected.evidenceDigest)||j.epoch!==BigInt(expected.epoch)||j.voucherDigest!==hash(expected.voucherDigest)||p.from!==j.payer||p.to!==j.worker||p.amount!==j.reward)throw Error("Settlement event mismatch");
 return {status:"confirmed",actualGasCostWei:String(e.actualGasCost),paymentConfirmed:true};
}
export async function reconcileAgentOperation({provider,bundler,operation,expected,entryPoint=ENTRYPOINT_V08,router,vault,entryPointCodeHash,routerCodeHash,accountCodeHash,vaultCodeHash}){
 if((await provider.getNetwork()).chainId!==4663n||addr(entryPoint)!==ENTRYPOINT_V08||quantity(await bundler.send("eth_chainId",[]))!==4663n)throw Error("Wrong chain");
 const packed=packSelfFundedOperation(operation);
 if(addr(operation.sender)!==addr(expected.sender)||operation.nonce!==expected.nonce)throw Error("Persisted operation mismatch");
 const hint=await bundler.send("eth_getUserOperationReceipt",[hash(expected.userOpHash)]);
 if(!hint)return {status:"pending",paymentConfirmed:false};
 const txHash=hash(hint.receipt?.transactionHash),receipt=await provider.getTransactionReceipt(txHash);
 if(!receipt||(await provider.getBlockNumber())-receipt.blockNumber+1<12)return {status:"pending",paymentConfirmed:false};
 if(receipt.status!==1||(await provider.getBlock(receipt.blockNumber))?.hash!==receipt.blockHash)throw Error("Noncanonical receipt");
 for(const [address,codeHash] of [[entryPoint,entryPointCodeHash],[router,routerCodeHash],[vault,vaultCodeHash],[operation.sender,accountCodeHash]]){
  const code=await provider.getCode(address,receipt.blockNumber);
  if(code==="0x"||keccak256(code)!==hash(codeHash))throw Error("Runtime identity mismatch");
 }
 const ep=new Contract(entryPoint,ABI,provider);
 if((await ep.getUserOpHash(packed,{blockTag:receipt.blockNumber})).toLowerCase()!==hash(expected.userOpHash))throw Error("Operation hash mismatch");
 const result=inspectOperationEvents({logs:receipt.logs,entryPoint,router,vault,expected});
 if((await provider.getBlock(receipt.blockNumber))?.hash!==receipt.blockHash)throw Error("Chain changed");
 return {...result,txHash,blockNumber:receipt.blockNumber,blockHash:receipt.blockHash};
}
