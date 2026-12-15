import {getAddress,ZeroAddress,verifyMessage,id} from "ethers";
import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
const address=x=>getAddress(x).toLowerCase();
const blocked=["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED"];
const validAgent=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
function gate(env,owner){if(env.SIGNER_PROVISIONING_PILOT_ENABLED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||blocked.some(k=>env[k]==="true")||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").map(x=>x.trim().toLowerCase()).includes(owner))throw Error("Signer provisioning unavailable");}
export function signerProvisionMessage({agentId,owner,vaultAddress,expiresAt}){
 if(!validAgent(agentId)||!Number.isSafeInteger(expiresAt)||address(owner)===ZeroAddress||address(vaultAddress)===ZeroAddress)throw Error("Invalid signer request");
 return ["VERION dedicated signer provisioning (no payment authorization)","Chain: 4663","Vault: "+address(vaultAddress),"Agent: "+agentId,"Owner: "+address(owner),"Expires: "+expiresAt].join("\n");
}
function requestId(agentId,owner,vaultAddress){return id(["verion-signer-v1","4663",vaultAddress,agentId,owner].join(":"));}
async function requireUnconfigured({provider,vault,agentId,owner,vaultAddress}){
 if((await provider.getNetwork()).chainId!==4663n||address(await vault.getAddress())!==vaultAddress)throw Error("Wrong chain or vault");
 const a=await vault.agents(agentId);
 if(address(a.owner)!==owner||address(a.owner)===ZeroAddress)throw Error("Current owner required");
 if(address(a.operator)!==ZeroAddress)throw Error("Existing operator must not be replaced");
}
function validate({agentId,owner,vaultAddress,expiresAt,signature,now}){
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt>now+300||typeof signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(signature))throw Error("Invalid signer request");
 try{if(address(verifyMessage(signerProvisionMessage({agentId,owner,vaultAddress,expiresAt}),signature))!==owner)throw Error("Invalid signer request");}catch{throw Error("Invalid signer request");}
}
// Stage only a signed owner request. No key is generated and no vault policy is changed.
export async function requestDedicatedSigner({pool,provider,vault,input,sessionOwner,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(!input||Object.keys(input).sort().join(",")!=="agentId,expiresAt,signature"||!validAgent(input.agentId))throw Error("Invalid signer request");
 const owner=address(sessionOwner),vaultAddress=address(robinhoodVaultAddress(env)),{agentId,expiresAt,signature}=input;
 gate(env,owner);validate({agentId,owner,vaultAddress,expiresAt,signature,now});
 await requireUnconfigured({provider,vault,agentId,owner,vaultAddress});
 const rid=requestId(agentId,owner,vaultAddress);
 const {rowCount}=await pool.query("INSERT INTO nevo_robinhood.signer_provision_requests(agent_id,owner,vault,request_id,expires_at,signature) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(agent_id) DO UPDATE SET expires_at=excluded.expires_at,signature=excluded.signature WHERE signer_provision_requests.state='requested' AND signer_provision_requests.owner=excluded.owner AND signer_provision_requests.vault=excluded.vault AND signer_provision_requests.request_id=excluded.request_id AND signer_provision_requests.expires_at<excluded.expires_at",[agentId,owner,vaultAddress,rid,expiresAt,signature]);
 return {agentId,status:rowCount===1?"requested":"unchanged",paymentAuthorized:false,signerReady:false};
}
// Adapter contract: createOrGet must be idempotent by requestId, generate non-exportable keys,
// and return ONLY {address,keyRef}; never return a raw private key or enable signing.
// Not connected to an HTTP route, scheduler or transaction worker until a provider is reviewed.
export async function provisionRequestedSigner({pool,provider,vault,agentId,adapter,env=process.env,clock=()=>Math.floor(Date.now()/1000)}){
 if(!validAgent(agentId)||env.SIGNER_PROVISIONING_PILOT_ENABLED!=="true"||typeof adapter?.createOrGet!=="function")throw Error("Signer provisioning unavailable");
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  const {rows:[r]}=await c.query("SELECT * FROM nevo_robinhood.signer_provision_requests WHERE agent_id=$1 FOR UPDATE",[agentId]);
  if(!r)throw Error("Signer request unavailable");
  const owner=address(r.owner),vaultAddress=address(robinhoodVaultAddress(env));
  gate(env,owner);
  if(r.vault!==vaultAddress||r.request_id!==requestId(agentId,owner,vaultAddress))throw Error("Invalid signer binding");
  if(r.state!=="requested"){await c.query("COMMIT");return {agentId,status:"unchanged",paymentAuthorized:false,signerReady:false};}
  const check=()=>validate({agentId,owner,vaultAddress,expiresAt:Number(r.expires_at),signature:r.signature,now:clock()});
  check();await requireUnconfigured({provider,vault,agentId,owner,vaultAddress});
  let key;try{key=await adapter.createOrGet({requestId:r.request_id,chainId:4663,vaultAddress,agentId,owner});}catch{throw Error("Signer provider unavailable");}
  if(!key||Object.keys(key).sort().join(",")!=="address,keyRef"||typeof key.keyRef!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(key.keyRef)||/^(?:0x)?[a-f0-9]{64}$/i.test(key.keyRef))throw Error("Invalid signer provider response");
  let operator;try{operator=address(key.address);}catch{throw Error("Invalid signer provider response");}
  if(operator===owner||operator===ZeroAddress||await provider.getCode(operator)!=="0x")throw Error("Invalid dedicated operator");
  check();await requireUnconfigured({provider,vault,agentId,owner,vaultAddress});
  const saved=await c.query("UPDATE nevo_robinhood.signer_provision_requests SET state='provisioned',operator_address=$2,key_ref=$3 WHERE agent_id=$1 AND state='requested'",[agentId,operator,key.keyRef]);
  if(saved.rowCount!==1)throw Error("Signer binding unavailable");
  await c.query("COMMIT");
  return {agentId,status:"provisioned",operatorAddress:operator,paymentAuthorized:false,signerReady:false};
 }catch{await c.query("ROLLBACK").catch(()=>{});throw Error("Signer provisioning rejected or unavailable");}finally{c.release();}
}
