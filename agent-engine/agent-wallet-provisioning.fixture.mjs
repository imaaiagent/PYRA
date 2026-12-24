// Provisioning workflow rehearsal only. Provider operations are represented
// as durable intents and synthetic observations. No HTTP, provider SDK,
// credentials, signing capability, wallet funding or production database.
import {getAddress,ZeroAddress,id,verifyMessage} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const closed=Object.freeze({paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,providerMutation:false,fundingAuthorized:false});
const deny=()=>Error("Wallet provisioning fixture blocked");
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const ident=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw deny();return a;};
const phases=["requested","policy_claimed","policy_observed","wallet_claimed","wallet_observed","review_ready","uncertain"];
function normalize(r){
 if(!uuid(r?.requestId)||!uint(r.agentId)||!ident(r.appId)||!ident(r.adminId)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<1)throw deny();
 const owner=addr(r.owner);
 if([d.vault,d.router,d.routeAddress,d.treasury].map(addr).includes(owner))throw deny();
 return {requestId:r.requestId,agentId:r.agentId,owner,appId:r.appId,adminId:r.adminId,expiresAt:r.expiresAt};
}
export function provisioningFixtureMessage(request){
 const r=normalize(request);
 return ["VERION wallet provisioning rehearsal v1","Chain: 4663","Request: "+r.requestId,"Agent: "+r.agentId,"Owner: "+r.owner,"Provider app: "+r.appId,"Policy administrator: "+r.adminId,"Expiry: "+r.expiresAt,"Synthetic setup only. No live wallet, policy mutation, funding, signing, payment or broadcast."].join("\n");
}
export function startProvisioningFixture({request,signature,sessionOwner,canonicalOwner,now}){
 const r=normalize(request),message=provisioningFixtureMessage(r);
 if(addr(sessionOwner)!==r.owner||addr(canonicalOwner)!==r.owner||!Number.isSafeInteger(now)||now<1||r.expiresAt<=now||r.expiresAt-now>900||!/^0x[0-9a-f]{130}$/i.test(signature||"")||addr(verifyMessage(message,signature))!==r.owner)throw deny();
 return {...closed,request:r,requestDigest:id(message),phase:"requested",revision:1,at:now,policy:null,wallet:null};
}
export function provisioningFixtureIntent(state){
 if(!state||!phases.includes(state.phase))throw deny();
 const operation=state.phase==="policy_claimed"?"create_deny_all_policy":state.phase==="wallet_claimed"?"create_unfunded_wallet":null;
 if(!operation)return null;
 return {...closed,fixture:true,operation,idempotencyKey:id(state.requestDigest+":"+operation),agentId:state.request.agentId,owner:state.request.owner,appId:state.request.appId,adminId:state.request.adminId,...(operation==="create_unfunded_wallet"?{policyId:state.policy.policyId}:{})};
}
export function advanceProvisioningFixture(state,{action,expectedRevision,now,observation}={}){
 if(!state||!phases.includes(state.phase)||expectedRevision!==state.revision||!Number.isSafeInteger(now)||now<state.at||["review_ready","uncertain"].includes(state.phase))throw deny();
 const next={...state,...closed,revision:state.revision+1,at:now};
 const r=state.request;
 // A claimed remote operation is never repeated, even after expiry.
 if(action==="uncertain"&&["policy_claimed","wallet_claimed"].includes(state.phase))return {...next,phase:"uncertain"};
 if(now>=r.expiresAt)throw deny();
 if(action==="claim_policy"&&state.phase==="requested"&&observation===undefined)return {...next,phase:"policy_claimed"};
 if(action==="observe_policy"&&state.phase==="policy_claimed"){
  const intent=provisioningFixtureIntent(state),o=observation;
  if(o?.fixture!==true||o.idempotencyKey!==intent.idempotencyKey||o.appId!==r.appId||o.adminId!==r.adminId||!ident(o.policyId)||o.denyAll!==true||o.allowRules!==0)throw deny();
  return {...next,phase:"policy_observed",policy:{policyId:o.policyId}};
 }
 if(action==="claim_wallet"&&state.phase==="policy_observed"&&observation===undefined)return {...next,phase:"wallet_claimed"};
 if(action==="observe_wallet"&&state.phase==="wallet_claimed"){
  const intent=provisioningFixtureIntent(state),o=observation;
  if(o?.fixture!==true||o.idempotencyKey!==intent.idempotencyKey||o.appId!==r.appId||o.adminId!==r.adminId||!ident(o.walletId)||o.policyId!==state.policy.policyId||o.chainId!==4663||o.balanceWei!=="0"||o.runtimeSignerCount!==0||o.exported!==false||o.imported!==false)throw deny();
  const wallet=addr(o.walletAddress);
  if([r.owner,d.vault,d.router,d.routeAddress,d.treasury].map(addr).includes(wallet))throw deny();
  return {...next,phase:"wallet_observed",wallet:{walletId:o.walletId,walletAddress:wallet}};
 }
 if(action==="finish_review"&&state.phase==="wallet_observed"&&observation===undefined)return {...next,phase:"review_ready"};
 throw deny();
}
export function projectProvisioningFixture(state){
 if(!state||!phases.includes(state.phase))throw deny();
 return {...closed,status:state.phase,agentId:state.request.agentId,requestId:state.request.requestId,revision:state.revision,fixture:true,walletCreated:false,policyChanged:false,requiresProductionProvisioningReview:true};
}
