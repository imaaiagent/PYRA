import {readExpiredVersionedScope,readExpiredGeneration4Scope,readExpiredGeneration4NoVoucher} from "./protocol-fee-versioned-scope.mjs";
import {runtimeQuorumPublicKey} from "./protocol-fee-runtime-quorum.mjs";
// Production read-only readiness. Never signs a voucher, signs a transaction,
// writes a journal, submits a payment or accepts an owner package.
import {readFileSync} from "node:fs";
import {createPublicKey,createPrivateKey} from "node:crypto";
import {Wallet,getAddress} from "ethers";
import {generationWorkerGate,assertGenerationSchemaReady,assertGenerationNoExecution} from "./protocol-fee-generation-live-scope.mjs";
import {inspectFeeHandoffKey} from "./protocol-fee-verifier-handoff.mjs";
import {verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {readCanonicalJobFeeScope} from "./protocol-fee-job-scope.mjs";
import {probeFeeWalletIdentity} from "./protocol-fee-wallet-binding.mjs";
import {parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
const t=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false};
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("Generation readiness blocked");
export async function observeGenerationReadiness({pool,provider,role,env={},fetchImpl=globalThis.fetch,versioned=false}={}){
 let c,stage="configuration";
 const generation4=versioned&&env.VERION_GENERATION4_READINESS_ENABLED==="true";
 const incident4=versioned&&env.VERION_GENERATION4_INCIDENT_REVIEW_ENABLED==="true";
 try{
  if((versioned?env.VERION_VERSIONED_READINESS_ENABLED:env.VERION_GENERATION_READINESS_ENABLED)!=="true"||(versioned&&["VERION_VERSIONED_SCHEMA_INSTALL_ENABLED","VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED","VERION_VERSIONED_WORKER_ENABLED","VERION_VERSIONED_AUTHORIZATION_ENABLED"].some(k=>env[k]==="true"))||env.VERION_GENERATION_WORKER_ENABLED!=="false"||env.VERION_FEE_RECOVERY_AUTHORIZATION_ENABLED!=="false"||!generationWorkerGate({pool,role,env:{...env,VERION_GENERATION_WORKER_ENABLED:"true"}}))return {...closed,status:"generation_readiness_disabled",stage};
  if(generation4&&incident4)return {...closed,status:"generation_readiness_disabled",stage};
  if((generation4||incident4)&&["VERION_VERSIONED_SCHEMA_INSTALL_ENABLED","VERION_VERSIONED_SCHEMA_ACTIVATE_ENABLED","VERION_VERSIONED_WORKER_ENABLED","VERION_VERSIONED_AUTHORIZATION_ENABLED","VERION_GENERATION_SCHEMA_INSTALL_ENABLED","VERION_GENERATION_SCHEMA_ACTIVATE_ENABLED"].some(k=>env[k]!=="false"))return {...closed,status:"generation4_readiness_disabled",stage};
  stage="handoff_key";
  const key=role==="payment"?createPrivateKey(env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY):createPublicKey(env.STANDARD_PRIVY_HANDOFF_PUBLIC_KEY);
  inspectFeeHandoffKey(key,env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST);
  stage="route";await verifyFeeRouteRelease(provider);
  c=await pool.connect();await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
  stage="journal";await assertGenerationSchemaReady(c,env);await assertGenerationNoExecution(c);
  if(!versioned)for(const table of ["protocol_fee_successor_proposals","protocol_fee_generation_cutovers","protocol_fee_generation_authorizations","protocol_fee_generation_vouchers"]){
   const {rows:[row]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+table+" WHERE job_id=$1) AS present",[t.jobId]);if(row?.present!==false)throw deny();
  }
  stage="canonical_job";const head=await provider.getBlock("latest");
  stage="versioned_scope";const lifecycle=incident4?await readExpiredGeneration4NoVoucher({client:c,provider,env,owner:env.ROUTER_TEST_OWNER,head}):generation4?await readExpiredGeneration4Scope({client:c,provider,env,owner:env.ROUTER_TEST_OWNER,head}):versioned?await readExpiredVersionedScope({client:c,provider,env,owner:env.ROUTER_TEST_OWNER,head}):null;
  stage="canonical_job";
  const s=await readCanonicalJobFeeScope({client:c,provider,jobId:t.jobId,sessionOwner:env.ROUTER_TEST_OWNER,deadline:head.timestamp+300,maxGasWei:"10000000000000",maxTotalWei:"20020000000000"});
  if(s.status!=="job_fee_scope_reviewed_only"||s.scope.nonce!==0)throw deny();
  const b=s.identity.binding;
  stage="provider_snapshot";
  const p=await probeFeeWalletIdentity({binding:b,legacy:s.identity.legacy,provider,env:{...env,VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true"},fetchImpl});
  if(p.status!=="fee_wallet_identity_observed"||p.snapshotsMatch!==true)throw deny();
  if(role==="verifier"){
   stage="verifier_identity";
   if(addr(new Wallet(env.ROUTER_VERIFIER_PRIVATE_KEY).address)!==addr(s.candidate.verifier)||addr(env.ROUTER_VERIFIER_ADDRESS)!==addr(s.candidate.verifier)||env.STANDARD_PRIVY_RUNTIME_APP_SECRET)throw deny();
  }else{
   // Classify the failure without returning keys, hashes of keys, raw
   // provider responses, or credentials. Preserve every existing check.
   stage="runtime_key_format";
   const fingerprint=k=>createPublicKey(parsePrivyAuthorizationKey(k)).export({format:"der",type:"spki"}).toString("base64");
   const fp=fingerprint(env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY),secret=env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET;
   stage="runtime_key_separation";
   for(const other of [env.STANDARD_PRIVY_RUNTIME_AUTH_KEY,env.STANDARD_PRIVY_POLICY_ADMIN_AUTH_KEY])if(other&&fingerprint(other)===fp)throw deny();
   stage="runtime_secret_separation";
   if(!secret||secret===env.STANDARD_PRIVY_READONLY_APP_SECRET||secret===env.STANDARD_PRIVY_RUNTIME_APP_SECRET)throw deny();
   stage="runtime_quorum_request";
   const headers={Authorization:"Basic "+Buffer.from(b.appId+":"+secret).toString("base64"),"privy-app-id":b.appId,Accept:"application/json"};
   const response=await fetchImpl("https://api.privy.io/v1/key_quorums/"+b.signerId,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(10000)});
   if(!response.ok){stage=response.status===401?"runtime_quorum_unauthenticated":response.status===403?"runtime_quorum_forbidden":response.status===404?"runtime_quorum_not_found":"runtime_quorum_http_error";throw deny();}
   stage="runtime_quorum_response";const raw=await response.text();if(Buffer.byteLength(raw)>65536)throw deny();
   const q=JSON.parse(raw);
   stage="runtime_quorum_identity";const actual=runtimeQuorumPublicKey(q,b.signerId);
   stage="runtime_quorum_public_key";if(actual!==fp)throw deny();
  }
  stage="freshness";const tip=await provider.getBlock("latest");
  if(!tip?.hash||tip.timestamp<s.candidate.head.timestamp||tip.timestamp-s.candidate.head.timestamp>15||(await provider.getBlock(s.candidate.head.number))?.hash!==s.candidate.head.hash||await provider.getTransactionCount(b.gasWallet,"latest")!==0||await provider.getTransactionCount(b.gasWallet,"pending")!==0)throw deny();
  return {...closed,status:incident4?"generation4_incident_and_role_readiness_observed":generation4?"generation4_readiness_observed":versioned?"versioned_readiness_observed":"generation_readiness_observed",role,jobId:t.jobId,epoch:s.scope.epoch,block:tip.number,gasWalletBalanceWei:String(s.gasWalletBalanceWei),handoffKeyMatches:true,providerSnapshotsMatch:true,...(versioned?{schemaStatus:lifecycle.schemaStatus,generation:lifecycle.generation,previousExpiryConfirmed:true,authorizationAvailable:false,...(incident4?{nextGeneration:5,priorDeadline:lifecycle.priorDeadline,confirmedBlock:lifecycle.confirmedBlock,voucherCount:lifecycle.voucherCount,attemptCount:lifecycle.attemptCount,hashCount:lifecycle.hashCount,outcomeCount:lifecycle.outcomeCount,nonce:lifecycle.nonce,onChainSettled:lifecycle.onChainSettled}:generation4?{nextGeneration:4}: {})}: {})};
 }catch{return {...closed,status:"generation_readiness_blocked",role,stage};}finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
}
