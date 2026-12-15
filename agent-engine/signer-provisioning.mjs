import {getAddress,ZeroAddress,verifyMessage,id} from "ethers";
import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
const address=x=>getAddress(x).toLowerCase();
const blocked=["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED"];
const ringPattern=/^projects\/[a-z0-9-]{1,63}\/locations\/[a-z0-9-]{1,63}\/keyRings\/[A-Za-z0-9_-]{1,63}$/;
function pinnedRing(env){const ring=env.SIGNER_PROVISIONING_KEY_RING;if(typeof ring!=="string"||!ringPattern.test(ring))throw Error("Signer key ring unavailable");return ring;}
const validAgent=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
function gate(env,owner){if(env.SIGNER_PROVISIONING_PILOT_ENABLED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||blocked.some(k=>env[k]==="true")||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").map(x=>x.trim().toLowerCase()).includes(owner))throw Error("Signer provisioning unavailable");}
export function signerProvisionMessage({agentId,owner,vaultAddress,keyRing,expiresAt}){
 if(typeof keyRing!=="string"||!ringPattern.test(keyRing)||!validAgent(agentId)||!Number.isSafeInteger(expiresAt)||address(owner)===ZeroAddress||address(vaultAddress)===ZeroAddress)throw Error("Invalid signer request");
 return ["VERION dedicated signer provisioning (no payment authorization)","Chain: 4663","Vault: "+address(vaultAddress),"Agent: "+agentId,"Owner: "+address(owner),"Key ring: "+keyRing,"Expires: "+expiresAt].join("\n");
}
function requestId(agentId,owner,vaultAddress){return id(["verion-signer-v1","4663",vaultAddress,agentId,owner].join(":"));}
async function requireUnconfigured({provider,vault,agentId,owner,vaultAddress}){
 if((await provider.getNetwork()).chainId!==4663n||address(await vault.getAddress())!==vaultAddress)throw Error("Wrong chain or vault");
 const a=await vault.agents(agentId);
 if(address(a.owner)!==owner||address(a.owner)===ZeroAddress)throw Error("Current owner required");
 if(address(a.operator)!==ZeroAddress)throw Error("Existing operator must not be replaced");
}
function validate({agentId,owner,vaultAddress,keyRing,expiresAt,signature,now}){
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt>now+300||typeof signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(signature))throw Error("Invalid signer request");
 try{if(address(verifyMessage(signerProvisionMessage({agentId,owner,vaultAddress,keyRing,expiresAt}),signature))!==owner)throw Error("Invalid signer request");}catch{throw Error("Invalid signer request");}
}
// Stage only a signed owner request. No key is generated and no vault policy is changed.
export async function requestDedicatedSigner({pool,provider,vault,input,sessionOwner,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(!input||Object.keys(input).sort().join(",")!=="agentId,expiresAt,signature"||!validAgent(input.agentId))throw Error("Invalid signer request");
 const owner=address(sessionOwner),vaultAddress=address(robinhoodVaultAddress(env)),{agentId,expiresAt,signature}=input;
 gate(env,owner);const keyRing=pinnedRing(env);validate({agentId,owner,vaultAddress,keyRing,expiresAt,signature,now});
 await requireUnconfigured({provider,vault,agentId,owner,vaultAddress});
 const rid=requestId(agentId,owner,vaultAddress);
 const {rowCount}=await pool.query("INSERT INTO nevo_robinhood.signer_provision_requests(agent_id,owner,vault,request_id,expires_at,signature,key_ring) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(agent_id) DO UPDATE SET expires_at=excluded.expires_at,signature=excluded.signature WHERE signer_provision_requests.state='requested' AND signer_provision_requests.owner=excluded.owner AND signer_provision_requests.vault=excluded.vault AND signer_provision_requests.request_id=excluded.request_id AND signer_provision_requests.key_ring=excluded.key_ring AND signer_provision_requests.expires_at<excluded.expires_at",[agentId,owner,vaultAddress,rid,expiresAt,signature,keyRing]);
 return {agentId,status:rowCount===1?"requested":"unchanged",paymentAuthorized:false,signerReady:false};
}
// Adapter contract: createOrGet must be idempotent by requestId, generate non-exportable keys,
// and return ONLY {address,keyRef,keyVersionResource}; never return a raw private key or enable signing.
// Not connected to an HTTP route, scheduler or transaction worker until a provider is reviewed.
export async function provisionRequestedSigner({pool,provider,vault,agentId,adapter,env=process.env,clock=()=>Math.floor(Date.now()/1000)}){
 if(!validAgent(agentId)||env.SIGNER_PROVISIONING_PILOT_ENABLED!=="true"||typeof adapter?.createOrGet!=="function")throw Error("Signer provisioning unavailable");
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  const {rows:[r]}=await c.query("SELECT * FROM nevo_robinhood.signer_provision_requests WHERE agent_id=$1 FOR UPDATE",[agentId]);
  if(!r)throw Error("Signer request unavailable");
  const owner=address(r.owner),vaultAddress=address(robinhoodVaultAddress(env));
  gate(env,owner);const keyRing=pinnedRing(env);
  if(r.key_ring!==keyRing)throw Error("Signer key ring mismatch or legacy binding");
  if(r.vault!==vaultAddress||r.request_id!==requestId(agentId,owner,vaultAddress))throw Error("Invalid signer binding");
  if(r.state!=="requested"){await c.query("COMMIT");return {agentId,status:"unchanged",paymentAuthorized:false,signerReady:false};}
  const check=()=>validate({agentId,owner,vaultAddress,expiresAt:Number(r.expires_at),signature:r.signature,keyRing,now:clock()});
  check();await requireUnconfigured({provider,vault,agentId,owner,vaultAddress});
  let key;try{key=await adapter.createOrGet({requestId:r.request_id,chainId:4663,vaultAddress,agentId,owner,keyRing});}catch{throw Error("Signer provider unavailable");}
  if(!key||Object.keys(key).sort().join(",")!=="address,keyRef,keyVersionResource"||typeof key.keyRef!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(key.keyRef)||/^(?:0x)?[a-f0-9]{64}$/i.test(key.keyRef))throw Error("Invalid signer provider response");
  const expectedRef="verion-"+Buffer.from(r.request_id.slice(2),"hex").toString("base64url");
  if(key.keyRef!==expectedRef||key.keyVersionResource!==keyRing+"/cryptoKeys/"+expectedRef+"/cryptoKeyVersions/1")throw Error("Invalid signer resource");
  let operator;try{operator=address(key.address);}catch{throw Error("Invalid signer provider response");}
  if(operator===owner||operator===ZeroAddress||await provider.getCode(operator)!=="0x")throw Error("Invalid dedicated operator");
  check();await requireUnconfigured({provider,vault,agentId,owner,vaultAddress});
  const saved=await c.query("UPDATE nevo_robinhood.signer_provision_requests SET state='provisioned',operator_address=$2,key_ref=$3,key_version_resource=$4 WHERE agent_id=$1 AND state='requested' AND key_ring=$5",[agentId,operator,key.keyRef,key.keyVersionResource,keyRing]);
  if(saved.rowCount!==1)throw Error("Signer binding unavailable");
  await c.query("COMMIT");
  return {agentId,status:"provisioned",operatorAddress:operator,paymentAuthorized:false,signerReady:false};
 }catch{await c.query("ROLLBACK").catch(()=>{});throw Error("Signer provisioning rejected or unavailable");}finally{c.release();}
}

 // Read-only lookup for a future restricted signer worker. This is not signing authorization.
 // Callers must separately validate current consent, job, budget, nonce and locked payment state.
export async function readBoundSigner({pool,provider,vault,agentId,sessionOwner,env=process.env}){
 try{
  if(!validAgent(agentId))throw Error("Invalid agent");
  const owner=address(sessionOwner),vaultAddress=address(robinhoodVaultAddress(env)),keyRing=pinnedRing(env);
  gate(env,owner);
  if((await provider.getNetwork()).chainId!==4663n||address(await vault.getAddress())!==vaultAddress)throw Error("Invalid chain or vault");
  const {rows:[r]}=await pool.query("SELECT agent_id::text,owner,vault,request_id,state,operator_address,key_ref,key_ring,key_version_resource FROM nevo_robinhood.signer_provision_requests WHERE agent_id=$1 AND owner=$2 AND vault=$3 AND state='provisioned'",[agentId,owner,vaultAddress]);
  const rid=requestId(agentId,owner,vaultAddress),keyRef="verion-"+Buffer.from(rid.slice(2),"hex").toString("base64url"),resource=keyRing+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1";
  if(!r||r.agent_id!==agentId||r.owner!==owner||r.vault!==vaultAddress||r.state!=="provisioned"||r.request_id!==rid||r.key_ring!==keyRing||r.key_ref!==keyRef||r.key_version_resource!==resource)throw Error("Invalid stored signer");
  const operator=address(r.operator_address);
  if(operator===owner||operator===ZeroAddress)throw Error("Invalid operator");
  const block=await provider.getBlock("latest");
  if(!block?.hash||!Number.isSafeInteger(block.number)||block.number<0)throw Error("Invalid block");
  const a=await vault.agents(agentId,{blockTag:block.number});
  if(address(a.owner)!==owner||address(a.operator)!==operator||await provider.getCode(operator,block.number)!=="0x"||(await provider.getBlock(block.number))?.hash!==block.hash)throw Error("On-chain binding mismatch");
  return {binding:{state:"provisioned",chainId:4663,agentId,owner,vault:vaultAddress,operatorAddress:operator,requestId:rid,keyRef,keyVersionResource:resource},pinnedKeyRing:keyRing,checkedBlock:block.number,paymentAuthorized:false,signerReady:false};
 }catch{throw Error("Bound signer unavailable");}
}

// Advisory database snapshot only, with no signing authority. Scope by operator
// across ALL payers and both settlement paths. Never return another agent's job IDs.
export async function inspectOperatorPaymentConflicts({pool,agentId,operator}){
 if(!validAgent(agentId))throw Error("Invalid agent");
 const op=address(operator);
 if(op===ZeroAddress)throw Error("Invalid operator");
 const {rows:[r]}=await pool.query(
 `SELECT
 EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p JOIN nevo_robinhood.jobs j ON j.id=p.job_id WHERE p.chain_id=4663 AND p.operator_address=$1 AND p.status IN ('prepared','signed','submitted','uncertain') AND j.payer_agent<>$2) OR
 EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a JOIN nevo_robinhood.native_settlement_reservations n ON n.job_id=a.job_id JOIN nevo_robinhood.jobs j ON j.id=a.job_id WHERE a.operator_address=$1 AND a.state IN ('prepared','submitted') AND (j.payer_agent<>$2 OR n.payer_agent<>$2)) AS cross_agent,
 EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.chain_id=4663 AND p.operator_address=$1 AND p.status IN ('prepared','signed','submitted','uncertain')) OR
 EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.operator_address=$1 AND a.state IN ('prepared','submitted')) AS unresolved`,[op,agentId]);
 if(typeof r?.cross_agent!=="boolean"||typeof r?.unresolved!=="boolean"||(r.cross_agent&&!r.unresolved))throw Error("Isolation status unavailable");
 return {crossAgent:r.cross_agent,unresolved:r.unresolved};
}
// Not used for recovery: an existing payment must be reconciled by the original path.
// A clean diagnostic is NOT an execution gate or a reservation. Future execution
// must repeat checks under shared DB locks and revalidate all consent and chain state.
export async function inspectBoundSignerIsolation(args){
 const base={paymentAuthorized:false,signerReady:false,mode:"advisory"};
 try{
  const {binding}=await readBoundSigner(args);
  const conflicts=await inspectOperatorPaymentConflicts({pool:args.pool,agentId:binding.agentId,operator:binding.operatorAddress});
  if(conflicts.crossAgent)return {...base,status:"cross_agent_conflict"};
  if(conflicts.unresolved)return {...base,status:"existing_payment_unresolved"};
  const [latest,pending]=await Promise.all(["latest","pending"].map(tag=>args.provider.getTransactionCount(binding.operatorAddress,tag)));
  if(!Number.isSafeInteger(latest)||!Number.isSafeInteger(pending)||latest<0||pending<latest)throw Error("Invalid nonce state");
  if(latest!==pending)return {...base,status:"operator_nonce_pending"};
  return {...base,status:"no_known_conflict"};
 }catch{return {...base,status:"unavailable"};}
}
