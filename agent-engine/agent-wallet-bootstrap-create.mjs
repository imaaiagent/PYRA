// Restricted provisioning release candidate. No startup or HTTP registration.
// Requires a separately deployed service, installed journal, exact owner
// signature and operator-pinned request digest. No funding or signer attachment.
import {getAddress,ZeroAddress,id,verifyMessage} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {buildBootstrapRequests,verifyBootstrapSnapshots} from "./privy-bootstrap-adapter.mjs";
const closed={paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,fundingAuthorized:false};
const deny=()=>Error("Wallet bootstrap blocked");
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw deny();return a;};
const ident=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
function scope(r){
 if(!uuid(r?.requestId)||!ident(r.policyId)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=0)throw deny();
 const plan=buildBootstrapRequests(r);
 return {requestId:r.requestId,agentId:r.agentId,owner:addr(r.owner),appId:r.appId,adminId:r.adminId,policyId:r.policyId,expiresAt:r.expiresAt,externalId:plan.externalId};
}
export function bootstrapOwnerMessage(request){
 const s=scope(request);
 return ["VERION dedicated wallet bootstrap v1","Chain: 4663","Vault: "+addr(d.vault),"Request: "+s.requestId,"Agent: "+s.agentId,"Agent owner: "+s.owner,"Provider app: "+s.appId,"Wallet administrator: "+s.adminId,"Existing no-allow policy: "+s.policyId,"External ID: "+s.externalId,"Expiry: "+s.expiresAt,"Authorize creation of one unfunded wallet only. No signer attachment, policy modification, funding or payment."].join("\n");
}
export function verifyBootstrapOwnerRequest({request,signature,sessionOwner,now}){
 const s=scope(request),message=bootstrapOwnerMessage(request);
 if(!Number.isSafeInteger(now)||now<1||s.expiresAt<=now||s.expiresAt-now>900||addr(sessionOwner)!==s.owner||!/^0x[0-9a-f]{130}$/i.test(signature||"")||addr(verifyMessage(message,signature))!==s.owner)throw deny();
 return {...s,requestDigest:id(message)};
}
function gate({env,s,pool}){
 if(env.VERION_BOOTSTRAP_CREATE_ENABLED!=="true"||env.VERION_BOOTSTRAP_CREATE_RELEASE!=="single-wallet-no-funds-v1"||env.RAILWAY_SERVICE_NAME!=="nevocops-wallet-provisioner"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||env.VERION_VERSIONED_WORKER_ENABLED==="true"||env.VERION_GENERATION_WORKER_ENABLED==="true"||env.VERION_BOOTSTRAP_APPROVED_REQUEST_DIGEST!==s.requestDigest||env.VERION_BOOTSTRAP_APPROVED_AGENT_ID!==s.agentId||env.VERION_BOOTSTRAP_APPROVED_POLICY_ID!==s.policyId||env.STANDARD_PRIVY_APP_ID!==s.appId||env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID!==s.adminId||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)throw deny();
 const url=new URL(env.ROBINHOOD_DATABASE_URL);
 if(url.hostname!=="postgres-f-so.railway.internal"||url.pathname!=="/railway")throw deny();
 for(const k of ["VERION_BOOTSTRAP_APP_SECRET","STANDARD_PRIVY_READONLY_APP_SECRET"]){
  if(typeof env[k]!=="string"||!env[k]||env[k].length>4096||/[\r\n]/.test(env[k]))throw deny();
 }
 if(env.VERION_BOOTSTRAP_APP_SECRET===env.STANDARD_PRIVY_READONLY_APP_SECRET)throw deny();
}
function verifyPolicy(s,p){
 const expected=buildBootstrapRequests(s).policy.body;
 if(p?.id!==s.policyId||p.name!==expected.name||p.owner_id!==s.adminId||p.chain_type!=="ethereum"||p.version!=="1.0"||!Array.isArray(p.rules)||p.rules.length!==0)throw deny();
}
async function claim(pool,s){
 const c=await pool.connect();
 try{
  await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows:[r]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE agent_id=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests WHERE agent_id=$1) AS conflict",[s.agentId]);
  if(r?.conflict!==false)throw deny();
  const result=await c.query("INSERT INTO nevo_robinhood.agent_wallet_bootstrap_claims(external_id,app_id,agent_id,owner_address,policy_id,request_digest,request_id,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING",[s.externalId,s.appId,s.agentId,s.owner,s.policyId,s.requestDigest,s.requestId,s.expiresAt]);
  await c.query("COMMIT");return result.rowCount===1;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function createRestrictedBootstrapWallet({pool,provider,vault,request,signature,sessionOwner,env={},clock=Date.now,fetchImpl=globalThis.fetch}={}){
 const blocked={...closed,status:"wallet_bootstrap_blocked",walletCreated:false};
 let claimed=false,s;
 try{
  s=verifyBootstrapOwnerRequest({request,signature,sessionOwner,now:Math.floor(clock()/1000)});
  gate({env,s,pool});
  if((await provider.getNetwork()).chainId!==4663n||addr(await vault.getAddress())!==addr(d.vault))throw deny();
  const head=await provider.getBlock("latest");
  if(!head?.hash||!Number.isSafeInteger(head.number)||addr((await vault.agents(s.agentId,{blockTag:head.number})).owner)!==s.owner)throw deny();
  const headers=secret=>({Authorization:"Basic "+Buffer.from(s.appId+":"+secret).toString("base64"),"privy-app-id":s.appId,Accept:"application/json"});
  const read=async(path,missingAllowed=false)=>{
   const r=await fetchImpl("https://api.privy.io/v1/"+path,{method:"GET",headers:headers(env.STANDARD_PRIVY_READONLY_APP_SECRET),redirect:"error",signal:AbortSignal.timeout(10000)});
   if(missingAllowed&&r.status===404)return null;
   if(!r.ok)throw deny();const raw=await r.text();if(Buffer.byteLength(raw)>262144)throw deny();return JSON.parse(raw);
  };
  const walletPath="wallets/ext_wal_"+s.externalId,policyPath="policies/"+s.policyId;
  verifyPolicy(s,await read(policyPath));
  if(await read(walletPath,true)!==null)throw deny();
  if((await provider.getBlock(head.number))?.hash!==head.hash||addr((await vault.agents(s.agentId)).owner)!==s.owner||Math.floor(clock()/1000)>=s.expiresAt)throw deny();
  claimed=await claim(pool,s);
  if(!claimed)return {...blocked,status:"bootstrap_claim_exists_no_retry"};
  // Claim must be committed before the external side effect. A crash,
  // timeout or ambiguous response never permits another POST.
  verifyPolicy(s,await read(policyPath));
  if(await read(walletPath,true)!==null||addr((await vault.agents(s.agentId)).owner)!==s.owner||Math.floor(clock()/1000)>=s.expiresAt)throw deny();
  const spec=buildBootstrapRequests(s).wallet;
  const response=await fetchImpl("https://api.privy.io"+spec.path,{method:"POST",headers:{...headers(env.VERION_BOOTSTRAP_APP_SECRET),"Content-Type":"application/json","privy-idempotency-key":s.requestDigest},body:JSON.stringify(spec.body),redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw deny();
  const raw=await response.text();if(Buffer.byteLength(raw)>262144)throw deny();
  const created=JSON.parse(raw);
  const checked=verifyBootstrapSnapshots({identity:s,policyId:s.policyId,policy:await read(policyPath),wallet:await read(walletPath)});
  if(checked.walletId!==created.id||checked.walletAddress!==addr(created.address)||await provider.getBalance(checked.walletAddress)!==0n||addr((await vault.agents(s.agentId)).owner)!==s.owner)throw deny();
  await pool.query("INSERT INTO nevo_robinhood.agent_wallet_bootstrap_observations(external_id,state,wallet_id,wallet_address) VALUES($1,'observed',$2,$3)",[s.externalId,checked.walletId,checked.walletAddress]);
  return {...closed,status:"bootstrap_wallet_observed",walletCreated:true,walletAddress:checked.walletAddress,providerEnforcementVerified:false};
 }catch{
  if(claimed){
   try{await pool.query("INSERT INTO nevo_robinhood.agent_wallet_bootstrap_observations(external_id,state) VALUES($1,'uncertain') ON CONFLICT DO NOTHING",[s.externalId]);}catch{}
   return {...closed,status:"bootstrap_reconciliation_required",walletCreated:null};
  }
  return blocked;
 }
}
