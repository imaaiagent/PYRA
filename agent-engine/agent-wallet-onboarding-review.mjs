// Candidate agent wallet onboarding and per-job policy review, not provisioning.
// No provider mutation, funding, signer transport, database writes or live release.
import {getAddress,ZeroAddress,id,verifyMessage} from "ethers";
import {feeRouteIdentity as d,buildFeePolicyPlan} from "./protocol-fee-release.mjs";
import {normalizeFeeIdentity,inspectFeeProviderSnapshots} from "./protocol-fee-wallet-binding.mjs";
import {privySnapshotDigest} from "./standard-privy-readonly.mjs";
const closed=Object.freeze({paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,walletCreated:false,policyChanged:false,fundingAuthorized:false});
const deny=()=>Error("Agent wallet setup review blocked");
const ident=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw deny();return a;};
function normalizeAgentWallet(identity,legacy){
 const b=identity,l=legacy;
 if(!b||!l||!uint(b.agentId)||![b.appId,b.walletId,b.signerId,b.policyOwnerId,l.walletId,l.policyId,l.signerId].every(ident)||
 b.walletId===l.walletId||b.signerId===l.signerId||b.signerId===b.policyOwnerId||addr(b.gasWallet)===addr(l.gasWallet))throw deny();
 const roles=[b.owner,b.gasWallet,d.vault,d.router,d.routeAddress,d.treasury].map(addr);
 if(new Set(roles).size!==roles.length)throw deny();
 return {agentId:b.agentId,owner:roles[0],gasWallet:roles[1],appId:b.appId,walletId:b.walletId,signerId:b.signerId,policyOwnerId:b.policyOwnerId,legacy:{walletId:l.walletId,policyId:l.policyId,signerId:l.signerId,gasWallet:addr(l.gasWallet)}};
}
export function agentWalletSetupMessage({identity,legacy,expiresAt}){
 const b=normalizeAgentWallet(identity,legacy);
 if(!Number.isSafeInteger(expiresAt)||expiresAt<1)throw deny();
 return ["VERION agent wallet setup review v1","Chain: 4663","Agent: "+b.agentId,"Owner: "+b.owner,"Fee wallet: "+b.walletId,"Fee wallet address: "+b.gasWallet,"App: "+b.appId,"Runtime signer: "+b.signerId,"Policy administrator: "+b.policyOwnerId,"Excluded legacy wallet: "+b.legacy.walletId,"Excluded legacy policy: "+b.legacy.policyId,"Excluded legacy signer: "+b.legacy.signerId,"Excluded legacy address: "+b.legacy.gasWallet,"Vault: "+addr(d.vault),"Router: "+addr(d.router),"Router code hash: "+d.routerCodeHash,"Fee route: "+addr(d.routeAddress),"Fee route code hash: "+d.routeCodeHash,"Treasury: "+addr(d.treasury),"Expiry: "+expiresAt,"Identity review only. No provisioning, policy changes, funding, transaction signing, payment authorization or broadcast. Each job requires separate exact policy and owner review."].join("\n");
}
export function verifyAgentWalletSetup({identity,legacy,sessionOwner,expiresAt,signature,now}){
 const b=normalizeAgentWallet(identity,legacy),message=agentWalletSetupMessage({identity,legacy,expiresAt});
 if(!Number.isSafeInteger(now)||now<1||expiresAt<=now||expiresAt-now>86400||addr(sessionOwner)!==b.owner||!/^0x[0-9a-f]{130}$/i.test(signature||"")||addr(verifyMessage(message,signature))!==b.owner)throw deny();
 return {...closed,status:"agent_wallet_setup_reviewed_only",identity:b,reviewDigest:id(message),expiresAt};
}
// Build a candidate provider policy for an exact reward. No API call.
// The amount is still exact; it is never a reusable unlimited spending rule.
export function planAgentJobPolicy({setup,job,now}){
 if(setup?.status!=="agent_wallet_setup_reviewed_only"||setup.paymentAuthorized!==false||setup.broadcast!==false||!Number.isSafeInteger(now)||now<1||setup.expiresAt<=now||
 !uuid(job?.id)||job.status!=="pending"||job.approval_signature!==null||job.payer_agent!==setup.identity.agentId||
 !uint(job.worker_agent)||job.worker_agent===job.payer_agent||!uint(job.reward_wei))throw deny();
 const fee=String(BigInt(job.reward_wei)/500n);
 const policy=buildFeePolicyPlan({rewardWei:job.reward_wei,feeWei:fee,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash});
 return {...closed,status:"agent_job_policy_plan_only",jobId:job.id,payerAgent:job.payer_agent,workerAgent:job.worker_agent,rewardWei:job.reward_wei,feeWei:fee,policy,requiresFreshOwnerJobApproval:true};
}
// Trusted internal caller must supply independent provider GET snapshots,
// never browser-supplied wallet data. This derives a candidate binding;
// it does not save a binding or prove provider-side enforcement.
export function reviewAgentJobWallet({setupInput,job,policy,wallet,now}){
 const setup=verifyAgentWalletSetup({...setupInput,now}),plan=planAgentJobPolicy({setup,job,now}),b=setup.identity;
 if(!ident(policy?.id))throw deny();
 const binding=normalizeFeeIdentity({jobId:job.id,agentId:b.agentId,owner:b.owner,gasWallet:b.gasWallet,appId:b.appId,walletId:b.walletId,signerId:b.signerId,policyOwnerId:b.policyOwnerId,policyId:policy.id,policyDigest:privySnapshotDigest(policy),walletDigest:privySnapshotDigest(wallet),vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:plan.rewardWei,feeWei:plan.feeWei},b.legacy);
 if(!inspectFeeProviderSnapshots({binding,legacy:b.legacy,policy,wallet}).snapshotsMatch)throw deny();
 return {...closed,status:"agent_job_wallet_reviewed_only",binding,legacy:b.legacy,requiresFreshOwnerJobApproval:true,providerEnforcementVerified:false};
}
