// Privy REST bootstrap adapter. Request builders are inert; the only network
// operation implemented here is GET reconciliation. No POST/PATCH/DELETE,
// runtime signer, funding, wallet signing, or automatic startup.
import {id,getAddress,ZeroAddress} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
const closed=Object.freeze({paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,providerMutation:false,fundingAuthorized:false});
const ident=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw Error("Invalid bootstrap address");return a;};
const deny=()=>Error("Privy bootstrap reconciliation unavailable");
function identity({appId,agentId,owner,adminId}={}){
 if(!ident(appId)||!uint(agentId)||!ident(adminId))throw deny();
 const o=addr(owner);
 if([d.vault,d.router,d.routeAddress,d.treasury].map(addr).includes(o))throw deny();
 return {appId,agentId,owner:o,adminId};
}
// Write-once, app-unique external ID (64 URL-safe characters). Bind to agent,
// chain, vault and app, not to a transient request or current owner.
// Ownership changes must be reconciled, not treated as new wallets.
export function bootstrapExternalId(args){
 const b=identity(args);
 return id(JSON.stringify(["VERION_BOOTSTRAP_V1",4663,addr(d.vault),b.appId,b.agentId])).slice(2);
}
export function buildBootstrapRequests(args){
 const b=identity(args),externalId=bootstrapExternalId(b);
 const policy={name:"VERION bootstrap "+externalId.slice(0,16),version:"1.0",chain_type:"ethereum",owner_id:b.adminId,rules:[{name:"Deny all wallet actions",method:"*",action:"DENY",conditions:[]}]};
 return {...closed,status:"privy_bootstrap_requests_review_only",externalId,policy:{method:"POST",path:"/v1/policies",body:policy},wallet:args.policyId===undefined?null:buildWalletRequest(b,args.policyId)};
}
function buildWalletRequest(b,policyId){
 if(!ident(policyId))throw deny();
 return {method:"POST",path:"/v1/wallets",body:{chain_type:"ethereum",owner_id:b.adminId,policy_ids:[policyId],additional_signers:[],external_id:bootstrapExternalId(b)}};
}
export function verifyBootstrapSnapshots({identity:input,policyId,policy,wallet}={}){
 const b=identity(input),plan=buildBootstrapRequests({...b,policyId}),w=plan.wallet.body,p=plan.policy.body;
 if(!ident(policyId)||policy?.id!==policyId||policy.owner_id!==b.adminId||policy.name!==p.name||policy.chain_type!=="ethereum"||policy.version!=="1.0"||!Array.isArray(policy.rules)||policy.rules.length!==1)throw deny();
 const rule=policy.rules[0];
 if(rule?.method!=="*"||rule.action!=="DENY"||!Array.isArray(rule.conditions)||rule.conditions.length!==0)throw deny();
 if(!ident(wallet?.id)||wallet.chain_type!=="ethereum"||wallet.owner_id!==b.adminId||wallet.external_id!==w.external_id||!Array.isArray(wallet.policy_ids)||wallet.policy_ids.length!==1||wallet.policy_ids[0]!==policyId||!Array.isArray(wallet.additional_signers)||wallet.additional_signers.length!==0||wallet.exported_at!==null||wallet.imported_at!==null||wallet.archived_at!==null)throw deny();
 const a=addr(wallet.address);
 if([b.owner,d.vault,d.router,d.routeAddress,d.treasury].map(addr).includes(a))throw deny();
 return {...closed,status:"bootstrap_snapshots_reviewed_only",walletId:wallet.id,walletAddress:a,policyId,externalId:w.external_id,providerEnforcementVerified:false};
}
// Read-only lookup against the documented Privy endpoint. The policy ID
// must come from a trusted durable provisioning receipt, not a browser.
// A 404 is not authorization to create another wallet.
export async function reconcilePrivyBootstrap({identity:input,policyId,env={},fetchImpl=globalThis.fetch}={}){
 const blocked={...closed,status:"bootstrap_reconciliation_blocked"};
 try{
  if(env.VERION_BOOTSTRAP_READONLY_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false")return blocked;
  const b=identity(input),secret=env.STANDARD_PRIVY_READONLY_APP_SECRET;
  if(!ident(policyId)||b.appId!==env.STANDARD_PRIVY_APP_ID||b.adminId!==env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID||typeof secret!=="string"||!secret||secret.length>4096||/[\r\n]/.test(secret))throw deny();
  const headers={Authorization:"Basic "+Buffer.from(b.appId+":"+secret).toString("base64"),"privy-app-id":b.appId,Accept:"application/json"};
  const get=async path=>{
   const res=await fetchImpl("https://api.privy.io/v1/"+path,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(10000)});
   if(!res.ok)throw deny();
   const raw=await res.text();if(Buffer.byteLength(raw)>262144)throw deny();
   return JSON.parse(raw);
  };
  const walletPath="wallets/ext_wal_"+bootstrapExternalId(b),policyPath="policies/"+policyId;
  const read=async()=>verifyBootstrapSnapshots({identity:b,policyId,policy:await get(policyPath),wallet:await get(walletPath)});
  const first=await read(),second=await read();
  if(first.walletId!==second.walletId||first.walletAddress!==second.walletAddress||first.policyId!==second.policyId)throw deny();
  return {...second,status:"bootstrap_reconciliation_observed"};
 }catch{return blocked;}
}
