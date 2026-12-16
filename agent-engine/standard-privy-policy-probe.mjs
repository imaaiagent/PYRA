import {getAddress} from "ethers";
import {privySnapshotDigest} from "./standard-privy-readonly.mjs";
const flags=["STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
const id=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const abi=[{type:"function",name:"settle",inputs:[{name:"v",type:"tuple",components:[{name:"jobId",type:"bytes32"},{name:"payer",type:"uint256"},{name:"worker",type:"uint256"},{name:"reward",type:"uint256"},{name:"evidenceDigest",type:"bytes32"},{name:"epoch",type:"uint256"},{name:"deadline",type:"uint256"}]},{name:"signature",type:"bytes"}],outputs:[],stateMutability:"nonpayable"}];
export function inspectPrivyPolicyRules(policy,{policyId,router,expectedOwnerId}){
 const condition=(field,value)=>({field_source:"ethereum_transaction",field,operator:"eq",value});
 const expected=[condition("to",getAddress(router).toLowerCase()),condition("chain_id","4663"),condition("value","0"),{field_source:"ethereum_calldata",field:"function_name",operator:"eq",value:"settle",abi}];
 const rule=policy?.rules?.[0];
 const rulesMatch=policy?.id===policyId&&policy.version==="1.0"&&policy.chain_type==="ethereum"&&Array.isArray(policy.rules)&&policy.rules.length===1&&rule?.method==="eth_signTransaction"&&rule.action==="ALLOW"&&Array.isArray(rule.conditions)&&rule.conditions.length===4&&privySnapshotDigest(rule.conditions)===privySnapshotDigest(expected);
 const ownerPresent=id(policy?.owner_id);
 return {rulesMatch,ownerPresent,ownerMatches:ownerPresent&&id(expectedOwnerId)&&policy.owner_id===expectedOwnerId};
}
export async function probePrivyPolicy({env=process.env,provider,fetchImpl=globalThis.fetch}={}){
 const base={policyEnforcementVerified:false,credentialScopeVerified:false,walletCreated:false,paymentAuthorized:false,broadcast:false};
 try{
 if(env.STANDARD_PRIVY_POLICY_PROBE_ENABLED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.SETTLEMENT_PAUSED!=="true"||flags.some(k=>env[k]==="true"))return {...base,status:"disabled"};
 const app=env.STANDARD_PRIVY_APP_ID,secret=env.STANDARD_PRIVY_READONLY_APP_SECRET,policyId=env.STANDARD_PRIVY_TEST_POLICY_ID;
 if(!id(app)||!id(policyId)||typeof secret!=="string"||!secret||secret.length>4096||/[\r\n]/.test(secret))return {...base,status:"configuration_missing"};
 if((await provider.getNetwork()).chainId!==4663n)return {...base,status:"wrong_chain"};
 const res=await fetchImpl("https://api.privy.io/v1/policies/"+policyId,{method:"GET",headers:{Authorization:"Basic "+Buffer.from(app+":"+secret).toString("base64"),"privy-app-id":app,Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!res.ok)return {...base,status:"provider_rejected",httpStatus:res.status};
 const raw=await res.text();if(Buffer.byteLength(raw)>262144)return {...base,status:"unexpected_response"};
 const policy=JSON.parse(raw),checks=inspectPrivyPolicyRules(policy,{policyId,router:env.ROUTER_ADDRESS,expectedOwnerId:env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID});
 return {...base,...checks,status:checks.rulesMatch?"rules_match":"rules_mismatch",policyDigest:privySnapshotDigest(policy)};
 }catch{return {...base,status:"inspection_unavailable"};}
}
