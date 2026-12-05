import {isDeepStrictEqual} from "node:util";
import {createHash} from "node:crypto";
import {Interface,id,toBeHex,toQuantity,keccak256} from "ethers";
export const SECURITY_TASK="contract_security_report";
const ZERO="0x"+"0".repeat(40);
const address=a=>typeof a==="string"&&/^0x[0-9a-f]{40}$/i.test(a);
const valid=n=>Number.isSafeInteger(n)&&n>0;
const hash=h=>typeof h==="string"&&/^0x[0-9a-f]{64}$/i.test(h);
const digest=r=>createHash("sha256").update(JSON.stringify(r)).digest("hex");
export const PROXY_SLOTS=Object.freeze(Object.fromEntries(["implementation","admin","beacon"].map(k=>[k,toBeHex(BigInt(id("eip1967.proxy."+k))-1n,32)])));
const abi=new Interface(["function owner() view returns(address)","function paused() view returns(bool)","function implementation() view returns(address)"]);
export function normalizeSecurityTask(t){
 if(!t||Object.keys(t).sort().join(",")!=="blockNumber,contract,type"||t.type!==SECURITY_TASK||!address(t.contract)||t.contract.toLowerCase()===ZERO||!valid(t.blockNumber))throw Error("Invalid security task");
 return {type:SECURITY_TASK,contract:t.contract.toLowerCase(),blockNumber:t.blockNumber};
}
async function canonical(p,n){
 const b=await p.getBlock(n);
 if(!b||b.number!==n||!hash(b.hash)||!valid(b.timestamp))throw Error("Canonical security block unavailable");
 return {hash:b.hash.toLowerCase(),timestamp:b.timestamp};
}
async function codeAt(p,a,n){
 const code=await p.getCode(a,n);
 if(typeof code!=="string"||code.length>131074||!/^0x(?:[0-9a-f]{2})*$/i.test(code))throw Error("Invalid contract code response");
 return code.toLowerCase();
}
function addressWord(raw){
 if(!hash(raw))throw Error("Invalid storage word");
 if(!/^0x0{24}/i.test(raw))return {status:"non_address_word",address:null,raw:raw.toLowerCase()};
 const a="0x"+raw.slice(-40).toLowerCase();
 return {status:a===ZERO?"zero":"address_observed",address:a,raw:raw.toLowerCase()};
}
function explicitRevert(e){
 const nested=e?.info?.error??e?.error;
 if(nested?.code===-32017||/rate limit|too many requests|429/i.test([e?.message,nested?.message].join(" ")))return false;
 return e?.code==="CALL_EXCEPTION"&&/execution reverted|revert(?:ed)?$/i.test(nested?.message??e?.reason??e?.message??"");
}
async function getter(p,a,n,method){
 let raw;
 try{raw=await p.send("eth_call",[{to:a,data:abi.encodeFunctionData(method),gas:"0x493e0"},toQuantity(n)]);}
 catch(e){if(explicitRevert(e))return {status:"reverted",value:null};throw e;}
 if(raw==="0x")return {status:"empty_response",value:null};
 if(!hash(raw))return {status:"noncanonical_response",value:null};
 try{
  const values=abi.decodeFunctionResult(method,raw);
  if(abi.encodeFunctionResult(method,values).toLowerCase()!==raw.toLowerCase())return {status:"noncanonical_response",value:null};
  return {status:"value_observed",value:typeof values[0]==="string"?values[0].toLowerCase():values[0]};
 }catch{return {status:"noncanonical_response",value:null};}
}
async function target(p,a,n){
 if(!a||a===ZERO)return null;
 const code=await codeAt(p,a,n);
 return {address:a,hasCode:code!=="0x",runtimeCodeHash:keccak256(code),runtimeCodeBytes:(code.length-2)/2};
}
export async function executeSecurityReport(task,p){
 const t=normalizeSecurityTask(task),n=t.blockNumber,a=t.contract;
 if((await p.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const head=await p.getBlockNumber();
 if(!valid(head)||head-n+1<12)throw Error("Insufficient confirmations");
 const before=await canonical(p,n),code=await codeAt(p,a,n);
 if(code==="0x")throw Error("Contract code unavailable");
 const slots={};
 for(const [k,slot] of Object.entries(PROXY_SLOTS))slots[k]=addressWord(await p.getStorage(a,slot,n));
 const clone=code.match(/^0x363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/);
 const cloneTarget=clone?"0x"+clone[1]:null;
 const implementation=await target(p,slots.implementation.address,n);
 const admin=await target(p,slots.admin.address,n);
 const beacon=await target(p,slots.beacon.address,n);
 const minimalProxyTarget=await target(p,cloneTarget,n);
 const beaconImplementation=beacon?.hasCode?await getter(p,beacon.address,n,"implementation"):null;
 const beaconTarget=beaconImplementation?.status==="value_observed"?await target(p,beaconImplementation.value,n):null;
 const owner=await getter(p,a,n,"owner"),paused=await getter(p,a,n,"paused");
 const signals=[];
 if(implementation)signals.push("eip1967_implementation_slot_nonzero");
 if(admin)signals.push("eip1967_admin_slot_nonzero");
 if(beacon)signals.push("eip1967_beacon_slot_nonzero");
 if(clone)signals.push("exact_erc1167_runtime_pattern");
 if(implementation&&beacon)signals.push("multiple_proxy_slot_indicators");
 if(Object.values(slots).some(s=>s.status==="non_address_word"))signals.push("noncanonical_proxy_slot_word");
 if([implementation,beacon,minimalProxyTarget,beaconTarget].some(x=>x&&!x.hasCode))signals.push("observed_target_without_runtime_code");
 if(owner.status==="value_observed")signals.push(owner.value===ZERO?"owner_getter_zero":"owner_getter_nonzero");
 if(paused.status==="value_observed"&&paused.value===true)signals.push("paused_getter_true");
 const after=await canonical(p,n);
 if(after.hash!==before.hash||after.timestamp!==before.timestamp)throw Error("Canonical security block changed");
 const result={...t,chainId:99901,blockHash:before.hash,timestamp:before.timestamp,runtimeCodeHash:keccak256(code),runtimeCodeBytes:(code.length-2)/2,slots,implementation,admin,beacon,minimalProxyTarget,beaconImplementation,beaconTarget,owner,paused,signals,coverage:"read_only_standard_proxy_and_getter_observations",auditStatus:"not_a_security_audit",paymentAuthorized:false};
 return {result,digest:digest(result),paymentAuthorized:false};
}
export async function verifySecurityReport(task,submitted,p){
 if(!submitted||Object.keys(submitted).sort().join(",")!=="digest,paymentAuthorized,result"||submitted.paymentAuthorized!==false)throw Error("Invalid security report envelope");
 const expected=await executeSecurityReport(task,p);
 if(!submitted.result||!isDeepStrictEqual(submitted.result,expected.result)||submitted.digest!==expected.digest)throw Error("Security evidence mismatch");
 return {state:"evidence_verified",taskType:SECURITY_TASK,resultDigest:expected.digest,paymentAuthorized:false};
}
