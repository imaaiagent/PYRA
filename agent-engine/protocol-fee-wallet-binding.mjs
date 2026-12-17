import {getAddress,ZeroAddress,verifyMessage,id,Contract,keccak256} from "ethers";
import {feeRouteIdentity as d,inspectFeePolicyPlan} from "./protocol-fee-release.mjs";
import {inspectWallet} from "./standard-privy-wallet-probe.mjs";
import {privySnapshotDigest} from "./standard-privy-readonly.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
const closed={paymentAuthorized:false,broadcast:false,executionReady:false,collectionEnabled:false,providerEnforcementVerified:false};
const deny=()=>Error("Fee wallet identity rejected");
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw deny();return a;};
const ident=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED"];
// Separate fee identity: existing zero-value wallet, policy and runtime signer
// are explicitly excluded. A shared policy administrator is permitted.
export function normalizeFeeIdentity(b,legacy){
 if(!b||!legacy||!uuid(b.jobId)||!uint(b.agentId)||!uint(b.rewardWei)||!uint(b.feeWei)||BigInt(b.rewardWei)/500n!==BigInt(b.feeWei)||![b.appId,b.walletId,b.policyId,b.signerId,b.policyOwnerId,legacy.walletId,legacy.policyId,legacy.signerId].every(ident)||![b.policyDigest,b.walletDigest].every(hash)||b.signerId===b.policyOwnerId||b.signerId===legacy.signerId||b.walletId===legacy.walletId||b.policyId===legacy.policyId||addr(b.gasWallet)===addr(legacy.gasWallet)||addr(b.router)!==addr(d.router)||b.routerCodeHash!==d.routerCodeHash||addr(b.vault)!==addr(d.vault)||addr(b.routeAddress)!==addr(d.routeAddress)||b.routeCodeHash!==d.routeCodeHash||addr(b.treasury)!==addr(d.treasury))throw deny();
 const roles=[b.owner,b.gasWallet,b.vault,b.router,b.routeAddress,b.treasury].map(addr);
 if(new Set(roles).size!==roles.length)throw deny();
 return {...b,owner:addr(b.owner),gasWallet:addr(b.gasWallet),vault:addr(b.vault),router:addr(b.router),routeAddress:addr(b.routeAddress),treasury:addr(b.treasury),internalReference:standardPrivyExternalId(b),provider:"privy",state:"identity_reviewed"};
}
export function feeWalletReviewMessage({binding,legacy,expiresAt}){
 const b=normalizeFeeIdentity(binding,legacy);
 if(!Number.isSafeInteger(expiresAt)||expiresAt<=0)throw deny();
 return ["VERION isolated paid-route wallet identity review v1","Chain: 4663","Job: "+b.jobId,"Agent: "+b.agentId,"Owner: "+b.owner,"Vault: "+b.vault,"Router: "+b.router,"Router code hash: "+b.routerCodeHash,"Fee route: "+b.routeAddress,"Fee route code hash: "+b.routeCodeHash,"Treasury: "+b.treasury,"Reward wei: "+b.rewardWei,"Exact fee wei: "+b.feeWei,"App: "+b.appId,"Fee wallet: "+b.walletId,"Fee gas address: "+b.gasWallet,"Fee policy: "+b.policyId,"Fee policy snapshot: "+b.policyDigest,"Fee wallet snapshot: "+b.walletDigest,"Dedicated runtime signer: "+b.signerId,"Policy administrator: "+b.policyOwnerId,"Excluded legacy wallet: "+legacy.walletId,"Excluded legacy gas address: "+addr(legacy.gasWallet),"Excluded legacy policy: "+legacy.policyId,"Excluded legacy signer: "+legacy.signerId,"Expiry: "+expiresAt,"Identity review only. No funding, policy mutation, voucher issuance, signing or payment authorization."].join("\n");
}
export function verifyFeeWalletReview({binding,legacy,expiresAt,signature,now}){
 const b=normalizeFeeIdentity(binding,legacy),message=feeWalletReviewMessage({binding:b,legacy,expiresAt});
 if(!Number.isSafeInteger(now)||now<=0||expiresAt<=now||expiresAt-now>300||!/^0x[0-9a-f]{130}$/i.test(signature||"")||addr(verifyMessage(message,signature))!==b.owner)throw deny();
 return {...closed,binding:b,reviewDigest:id(message),status:"fee_identity_review_verified"};
}
export function inspectFeeProviderSnapshots({binding,legacy,policy,wallet}){
 const b=normalizeFeeIdentity(binding,legacy);
 const p=inspectFeePolicyPlan(policy,{policyId:b.policyId,legacyPolicyId:legacy.policyId,expectedOwnerId:b.policyOwnerId,rewardWei:b.rewardWei,feeWei:b.feeWei,routeAddress:b.routeAddress,routeCodeHash:b.routeCodeHash});
 const w=inspectWallet(wallet,{walletId:b.walletId,address:b.gasWallet,ownerId:b.policyOwnerId,policyId:b.policyId,signerId:b.signerId,externalId:undefined});
 const matches=p.rulesMatch&&w.identityMatches&&w.ownerMatches&&w.policyMatches&&w.signerMatches&&w.unexported&&w.active&&w.notImported&&wallet.external_id==null&&privySnapshotDigest(policy)===b.policyDigest&&privySnapshotDigest(wallet)===b.walletDigest;
 return {...closed,snapshotsMatch:matches,status:matches?"fee_provider_snapshots_match":"fee_provider_snapshots_mismatch"};
}
// Read-only GET probe; no credentials returned. Requires exact job binding
// and reviewed digests. Snapshot equality is not provider enforcement proof.
export async function probeFeeWalletIdentity({binding,legacy,provider,env={},fetchImpl=globalThis.fetch}={}){
 try{
 if(env.VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true"))return {...closed,status:"disabled"};
 const b=normalizeFeeIdentity(binding,legacy),secret=env.STANDARD_PRIVY_READONLY_APP_SECRET;
 if(b.jobId!==env.VERION_PROTOCOL_FEE_TEST_JOB_ID||b.appId!==env.STANDARD_PRIVY_APP_ID||b.walletId!==env.VERION_PROTOCOL_FEE_WALLET_ID||b.policyId!==env.VERION_PROTOCOL_FEE_POLICY_ID||b.signerId!==env.VERION_PROTOCOL_FEE_RUNTIME_SIGNER_ID||b.policyOwnerId!==env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID||legacy.walletId!==env.STANDARD_PRIVY_TEST_WALLET_ID||legacy.policyId!==env.STANDARD_PRIVY_TEST_POLICY_ID||legacy.signerId!==env.STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID||addr(legacy.gasWallet)!==addr(env.STANDARD_PRIVY_TEST_WALLET_ADDRESS)||typeof secret!=="string"||!secret||secret.length>4096||/[\r\n]/.test(secret))throw deny();
 if((await provider.getNetwork()).chainId!==4663n)throw deny();
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.number))throw deny();
 const vault=new Contract(b.vault,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const a=await vault.agents(b.agentId,{blockTag:head.number});
 if(addr(a.owner)!==b.owner||addr(a.operator)!==b.router||keccak256(await provider.getCode(b.routeAddress,head.number))!==b.routeCodeHash||keccak256(await provider.getCode(b.router,head.number))!==b.routerCodeHash||await provider.getCode(b.gasWallet,head.number)!=="0x")throw deny();
 const headers={Authorization:"Basic "+Buffer.from(b.appId+":"+secret).toString("base64"),"privy-app-id":b.appId,Accept:"application/json"};
 async function read(path){const res=await fetchImpl("https://api.privy.io/v1/"+path,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(10000)});if(!res.ok)throw deny();const raw=await res.text();if(Buffer.byteLength(raw)>262144)throw deny();return JSON.parse(raw);}
 for(let i=0;i<2;i++){
 const [policy,wallet]=await Promise.all([read("policies/"+b.policyId),read("wallets/"+b.walletId)]);
 if(!inspectFeeProviderSnapshots({binding:b,legacy,policy,wallet}).snapshotsMatch)throw deny();
 }
 if((await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getNetwork()).chainId!==4663n)throw deny();
 return {...closed,status:"fee_wallet_identity_observed",snapshotsMatch:true,block:head.number};
 }catch{return {...closed,status:"fee_wallet_inspection_blocked"};}
}
