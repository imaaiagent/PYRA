import {createHash,sign} from "node:crypto";
import {Contract,Interface,Transaction,getAddress,keccak256,verifyMessage,ZeroAddress,ZeroHash} from "ethers";
import {canonicalPrivyRequest,parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
import {probePrivyWallet} from "./standard-privy-wallet-probe.mjs";
import {probePrivyPolicy} from "./standard-privy-policy-probe.mjs";
import {manualPrivyReviewMessage} from "./standard-privy-manual-review.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
const addr=x=>getAddress(x).toLowerCase(),valid=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x),hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const abi=new Interface(["function settle((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline) v,bytes signature)"]);
const base={paymentAuthorized:false,broadcast:false,policyEnforcementVerified:false,executionReady:false};
export function syntheticPrivyCases(router,owner){
 // Every case has gas limit 1 (below intrinsic gas), no valid voucher and
 // no executable reward. Never expose returned raw bytes or send them to a chain.
 const tx={type:2,chainId:4663,to:addr(router),value:0n,nonce:0,gasLimit:1n,maxFeePerGas:1n,maxPriorityFeePerGas:0n,data:abi.encodeFunctionData("settle",[[ZeroHash,0n,0n,0n,ZeroHash,0n,0n],"0x"])};
 return [{name:"allowed_shape",tx,allow:true},{name:"wrong_recipient",tx:{...tx,to:addr(owner)},allow:false},{name:"wrong_chain",tx:{...tx,chainId:1},allow:false},{name:"nonzero_value",tx:{...tx,value:1n},allow:false},{name:"wrong_function",tx:{...tx,data:"0x"},allow:false}];
}
const quantity=x=>"0x"+BigInt(x).toString(16);
function payload(t){return {method:"eth_signTransaction",params:{transaction:{type:2,chain_id:t.chainId,to:t.to,value:quantity(t.value),nonce:quantity(t.nonce),gas_limit:quantity(t.gasLimit),max_fee_per_gas:quantity(t.maxFeePerGas),max_priority_fee_per_gas:quantity(t.maxPriorityFeePerGas),data:t.data}}};}
export async function probePrivyEnforcement({pool,provider,env=process.env,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 let stage="gate";const results=[];
 try{
 if(env.STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED!=="true"||env.STANDARD_PRIVY_ENFORCEMENT_ACK!=="unfunded-sign-only-v1"||env.SETTLEMENT_PAUSED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.STANDARD_AGENT_LOCAL_TEST==="true"||flags.some(k=>env[k]==="true"))return {...base,status:"disabled"};
 const agentId=env.ROUTER_TEST_PAYER_AGENT_ID,owner=addr(env.ROUTER_TEST_OWNER),vault=addr(env.ROBINHOOD_VAULT_ADDRESS),router=addr(env.ROUTER_ADDRESS),gasWallet=addr(env.STANDARD_PRIVY_TEST_WALLET_ADDRESS),appId=env.STANDARD_PRIVY_APP_ID,walletId=env.STANDARD_PRIVY_TEST_WALLET_ID,policyId=env.STANDARD_PRIVY_TEST_POLICY_ID,signerId=env.STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID,policyOwnerId=env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID,routerCodeHash=env.ROUTER_CODE_HASH,policyDigest=env.STANDARD_PRIVY_REVIEWED_POLICY_DIGEST,walletDigest=env.STANDARD_PRIVY_REVIEWED_WALLET_DIGEST;
 if(!/^[1-9][0-9]{0,77}$/.test(agentId||"")||agentId!==env.STANDARD_PRIVY_TEST_AGENT_ID||!([appId,walletId,policyId,signerId,policyOwnerId].every(valid))||signerId===policyOwnerId||![routerCodeHash,policyDigest,walletDigest].every(hash)||new Set([owner,vault,router,gasWallet]).size!==4||[owner,vault,router,gasWallet].includes(ZeroAddress)||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").some(x=>x.trim().toLowerCase()===owner))return {...base,status:"configuration_mismatch"};
 const secret=env.STANDARD_PRIVY_RUNTIME_APP_SECRET;if(typeof secret!=="string"||!secret||secret.length>4096||/[\r\n]/.test(secret))return {...base,status:"credentials_missing"};
 const key=parsePrivyAuthorizationKey(env.STANDARD_PRIVY_RUNTIME_AUTH_KEY);
 stage="owner_review";
 const b={agentId,owner,vault,router,routerCodeHash,gasWallet,appId,walletId,policyId,policyDigest,walletDigest,signerId,policyOwnerId};
 b.internalReference=standardPrivyExternalId(b);
 const {rows:[r]}=await pool.query("SELECT * FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=$1",[agentId]);
 if(!r||r.review_mode!=="manual_pilot"||r.owner!==owner||r.vault!==vault||r.router!==router||r.router_code_hash!==routerCodeHash||r.gas_wallet!==gasWallet||r.app_id!==appId||r.wallet_id!==walletId||r.policy_id!==policyId||r.policy_digest!==policyDigest||r.wallet_digest!==walletDigest||r.runtime_signer_id!==signerId||r.policy_owner_id!==policyOwnerId||r.external_id!==b.internalReference||!Number.isSafeInteger(Number(r.expires_at))||addr(verifyMessage(manualPrivyReviewMessage(b,Number(r.expires_at)),r.signature))!==owner)return {...base,status:"owner_review_mismatch"};
 stage="chain";
 async function chainSafe(){
 if((await provider.getNetwork()).chainId!==4663n)return false;
 const head=await provider.getBlock("latest");if(!head?.hash)return false;
 const v=new Contract(vault,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const a=await v.agents(agentId,{blockTag:head.number});
 return addr(a.owner)===owner&&addr(a.operator)===router&&keccak256(await provider.getCode(router,head.number))===routerCodeHash&&await provider.getCode(gasWallet,head.number)==="0x"&&await provider.getBalance(gasWallet,"latest")===0n&&await provider.getBalance(gasWallet,"pending")===0n&&await provider.getTransactionCount(gasWallet,"latest")===0&&await provider.getTransactionCount(gasWallet,"pending")===0&&(await provider.getBlock(head.number))?.hash===head.hash;
 }
 if(!await chainSafe())return {...base,status:"unfunded_chain_gate_failed"};
 stage="provider_controls";
 async function controls(){
 const p=await probePrivyPolicy({env:{...env,STANDARD_PRIVY_POLICY_PROBE_ENABLED:"true"},provider,fetchImpl});
 const w=await probePrivyWallet({env:{...env,STANDARD_PRIVY_WALLET_PROBE_ENABLED:"true"},provider,fetchImpl});
 return p.rulesMatch===true&&p.ownerMatches===true&&p.policyDigest===policyDigest&&w.identityMatches===true&&w.ownerMatches===true&&w.policyMatches===true&&w.signerMatches===true&&w.unexported===true&&w.active===true&&w.notImported===true&&w.externalIdPresent===false&&w.walletDigest===walletDigest;
 }
 if(!await controls())return {...base,status:"provider_controls_mismatch"};
 stage="sign_only";
 for(const c of syntheticPrivyCases(router,owner)){
 if(!await chainSafe())return {...base,status:"unfunded_chain_gate_failed",results};
 const url="https://api.privy.io/v1/wallets/"+walletId+"/rpc",body=payload(c.tx),now=clock();
 if(!Number.isSafeInteger(now)||now<=0)throw Error("clock");
 const headers={"privy-app-id":appId,"privy-request-expiry":String(now+15000),"privy-idempotency-key":createHash("sha256").update("verion-unfunded-v1:"+walletId+":"+canonicalPrivyRequest(body)).digest("hex")};
 const signature=sign("sha256",Buffer.from(canonicalPrivyRequest({version:1,method:"POST",url,body,headers})),key).toString("base64");
 const res=await fetchImpl(url,{method:"POST",headers:{...headers,Authorization:"Basic "+Buffer.from(appId+":"+secret).toString("base64"),"Content-Type":"application/json","privy-authorization-signature":signature},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(10000)});
 const raw=await res.text();if(Buffer.byteLength(raw)>16384)throw Error("response size");
 const data=JSON.parse(raw);
 if(!res.ok){
 const code=data?.code??data?.error?.code;
 const policyDenied=code==="policy_violation";
 const safeCode=["policy_violation","zero_correct_authorization_signatures","insufficient_correct_authorization_signatures","missing_or_empty_authorization_header","request_expired","insufficient_app_secret_permissions","insufficient_funds"].includes(code)?code:"other";
 results.push({name:c.name,status:!c.allow&&policyDenied?"policy_denied":"inconclusive",httpStatus:res.status,code:safeCode});
 if(c.allow||!policyDenied)return {...base,status:"probe_inconclusive",results};
 }else{
 if(!c.allow)return {...base,status:"unexpected_policy_allow",results:[...results,{name:c.name,status:"unexpected_success"}]};
 const parsed=Transaction.from(data?.data?.signed_transaction);
 if(data.method!=="eth_signTransaction"||!parsed.isSigned()||addr(parsed.from)!==gasWallet||parsed.unsignedSerialized!==Transaction.from(c.tx).unsignedSerialized||parsed.gasLimit!==1n)return {...base,status:"signed_response_mismatch",results};
 results.push({name:c.name,status:"synthetic_signature_verified"});
 }
 }
 stage="postcheck";if(!await chainSafe()||!await controls())return {...base,status:"postcheck_failed",results};
 return {...base,status:"synthetic_policy_cases_passed",syntheticPolicyCasesVerified:true,results};
 }catch{return {...base,status:"probe_unavailable",stage,results};}
}
