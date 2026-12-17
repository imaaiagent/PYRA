import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {getAddress,keccak256,Interface} from "ethers";
const d=JSON.parse(readFileSync(new URL("./protocol-fee-route-deployment.json",import.meta.url)));
const abi=[{type:"function",name:"settleWithFee",inputs:[{name:"voucher",type:"tuple",components:[{name:"jobId",type:"bytes32"},{name:"payer",type:"uint256"},{name:"worker",type:"uint256"},{name:"reward",type:"uint256"},{name:"evidenceDigest",type:"bytes32"},{name:"epoch",type:"uint256"},{name:"deadline",type:"uint256"}]},{name:"signature",type:"bytes"}],outputs:[],stateMutability:"payable"}];
const getters=new Interface(["function router() view returns(address)","function routerCodeHash() view returns(bytes32)","function TREASURY() view returns(address)","function FEE_BPS() view returns(uint256)","function feeFor(uint256) view returns(uint256)","function vault() view returns(address)"]);
const addr=x=>getAddress(x).toLowerCase();
const sha=x=>createHash("sha256").update(Buffer.from(x.slice(2),"hex")).digest("hex");
const validHex=x=>typeof x==="string"&&/^0x(?:[0-9a-f]{2})+$/i.test(x);
const deny=()=>Error("Fee route release verification failed");
const closed={productionActivated:false,collectionEnabled:false,paymentAuthorized:false,broadcast:false};
export const feeRouteIdentity=Object.freeze({...d});
// Trusted RPC read only. Never accepts caller-provided identity pins.
export async function verifyFeeRouteRelease(provider){
 if((await provider.getNetwork()).chainId!==4663n)throw deny();
 const [head,t,r]=await Promise.all([provider.getBlock("latest"),provider.getTransaction(d.deploymentTx),provider.getTransactionReceipt(d.deploymentTx)]);
 if(!head?.hash||!Number.isSafeInteger(head.number)||!t||!r||head.number-r.blockNumber+1<12||r.status!==1||r.blockNumber!==d.deploymentBlock||r.hash!==d.deploymentTx||t.hash!==d.deploymentTx||t.chainId!==4663n||t.to!==null||r.to!==null||t.value!==0n||addr(t.from)!==addr(d.deployer)||addr(r.from)!==addr(d.deployer)||addr(r.contractAddress)!==addr(d.routeAddress)||t.blockNumber!==r.blockNumber||t.blockHash!==r.blockHash||!validHex(t.data)||sha(t.data)!==d.creationSha256)throw deny();
 if((await provider.getBlock(r.blockNumber))?.hash!==r.blockHash)throw deny();
 const [code,routerCode,vaultCode]=await Promise.all([provider.getCode(d.routeAddress,head.number),provider.getCode(d.router,head.number),provider.getCode(d.vault,head.number)]);
 if(![code,routerCode,vaultCode].every(validHex)||keccak256(code)!==d.routeCodeHash||sha(code)!==d.runtimeSha256||keccak256(routerCode)!==d.routerCodeHash)throw deny();
 const read=async(to,name,args=[])=>getters.decodeFunctionResult(name,await provider.call({to,data:getters.encodeFunctionData(name,args),blockTag:head.number}))[0];
 const [router,routerHash,treasury,bps,fee,vault]=await Promise.all([read(d.routeAddress,"router"),read(d.routeAddress,"routerCodeHash"),read(d.routeAddress,"TREASURY"),read(d.routeAddress,"FEE_BPS"),read(d.routeAddress,"feeFor",[500n]),read(d.router,"vault")]);
 if(addr(router)!==addr(d.router)||routerHash!==d.routerCodeHash||addr(treasury)!==addr(d.treasury)||bps!==20n||fee!==1n||addr(vault)!==addr(d.vault)||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(r.blockNumber))?.hash!==r.blockHash||(await provider.getNetwork()).chainId!==4663n)throw deny();
 return {...closed,status:"fee_route_identity_verified",block:head.number,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash};
}
// Candidate separate Privy rule, not a policy mutation or execution authorization.
// Exact fee only. Exact job, voucher, deadline and total cap must ALSO pass
// protocol-fee-consent.mjs and durable execution journal before any signing.
export function buildFeePolicyPlan({rewardWei,feeWei,routeAddress,routeCodeHash}={}){
 const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
 if(!uint(rewardWei)||!uint(feeWei)||BigInt(feeWei)!==BigInt(rewardWei)/500n||addr(routeAddress)!==addr(d.routeAddress)||routeCodeHash!==d.routeCodeHash)throw deny();
 const cond=(field,value)=>({field_source:"ethereum_transaction",field,operator:"eq",value});
 return {...closed,chain_type:"ethereum",version:"1.0",rules:[{name:"VERION optional fee route exact value",method:"eth_signTransaction",action:"ALLOW",conditions:[cond("to",addr(d.routeAddress)),cond("chain_id","4663"),cond("value",feeWei),{field_source:"ethereum_calldata",field:"function_name",operator:"eq",value:"settleWithFee",abi:structuredClone(abi)}]}]};
}
export function inspectFeePolicyPlan(policy,{policyId,legacyPolicyId,expectedOwnerId,...terms}={}){
 const valid=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
 const plan=buildFeePolicyPlan(terms);
 const expected=plan.rules[0],actual=policy?.rules?.[0];
 const rulesMatch=valid(policyId)&&valid(legacyPolicyId)&&policyId!==legacyPolicyId&&valid(expectedOwnerId)&&policy?.id===policyId&&policy.owner_id===expectedOwnerId&&policy.chain_type===plan.chain_type&&policy.version===plan.version&&Array.isArray(policy.rules)&&policy.rules.length===1&&actual?.method===expected.method&&actual.action===expected.action&&isDeepStrictEqual(actual.conditions,expected.conditions);
 return {...closed,rulesMatch,providerEnforcementVerified:false};
}
