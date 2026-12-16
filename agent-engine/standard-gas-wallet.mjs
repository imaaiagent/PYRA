import {getAddress,ZeroAddress,id,verifyMessage,keccak256,Contract} from "ethers";
const deny=()=>Error("Standard gas wallet request unavailable");
const address=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw deny();return a;};
const validAgent=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const ring=/^projects\/[a-z0-9-]{1,63}\/locations\/[a-z0-9-]{1,63}\/keyRings\/[A-Za-z0-9_-]{1,63}$/;
const blocked=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED"];
function config(env,owner,agentId){
 if(env.STANDARD_GAS_WALLET_PROVISIONING_ENABLED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||env.SETTLEMENT_PAUSED!=="true"||blocked.some(k=>env[k]==="true")||env.STANDARD_GAS_TEST_AGENT_ID!==agentId||!validAgent(agentId)||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").map(x=>x.trim().toLowerCase()).includes(owner))throw deny();
 const keyRing=env.STANDARD_GAS_KEY_RING,vault=address(env.ROBINHOOD_VAULT_ADDRESS),router=address(env.ROUTER_ADDRESS),routerCodeHash=env.ROUTER_CODE_HASH;
 if(!ring.test(keyRing||"")||!/^0x[0-9a-f]{64}$/.test(routerCodeHash||"")||new Set([owner,vault,router]).size!==3)throw deny();
 return {owner,agentId,keyRing,vault,router,routerCodeHash};
}
function rid(c){return id(["verion-standard-gas-v1","4663",c.vault,c.agentId,c.owner].join(":"));}
function resource(c){const keyRef="verion-"+Buffer.from(rid(c).slice(2),"hex").toString("base64url");return {keyRef,keyVersionResource:c.keyRing+"/cryptoKeys/"+keyRef+"/cryptoKeyVersions/1"};}
export function standardGasProvisionMessage(c){
 if(!validAgent(c.agentId)||!ring.test(c.keyRing||"")||!/^0x[0-9a-f]{64}$/.test(c.routerCodeHash||"")||!Number.isSafeInteger(c.expiresAt)||c.expiresAt<=0)throw deny();
 return ["VERION standard gas wallet provisioning v1","Chain: 4663","Agent: "+c.agentId,"Owner: "+address(c.owner),"Vault: "+address(c.vault),"Router: "+address(c.router),"Router runtime hash: "+c.routerCodeHash,"Key ring: "+c.keyRing,"Expiry: "+c.expiresAt,"Create a dedicated gas wallet only. No funding, spending, payment or vault policy authorization."].join("\n");
}
function auth(c,expiresAt,signature,now){
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt>now+300||!/^0x[0-9a-f]{130}$/i.test(signature||"")||address(verifyMessage(standardGasProvisionMessage({...c,expiresAt}),signature))!==c.owner)throw deny();
}
async function verifyChain({provider,vault,c,gasWallet,routerContract}){
 if((await provider.getNetwork()).chainId!==4663n||address(await vault.getAddress())!==c.vault)throw deny();
 const head=await provider.getBlock("latest");if(!head?.hash||!Number.isSafeInteger(head.number))throw deny();
 const at={blockTag:head.number},a=await vault.agents(c.agentId,at);
 if(address(a.owner)!==c.owner||![ZeroAddress,c.router].includes(getAddress(a.operator).toLowerCase()))throw deny();
 const code=await provider.getCode(c.router,head.number);
 if(code==="0x"||keccak256(code)!==c.routerCodeHash)throw deny();
 const r=routerContract??new Contract(c.router,["function vault() view returns(address)"],provider);
 if(address(await r.getAddress())!==c.router||address(await r.vault(at))!==c.vault)throw deny();
 if(gasWallet&&([c.owner,c.vault,c.router].includes(gasWallet)||await provider.getCode(gasWallet,head.number)!=="0x"))throw deny();
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
 return {block:head.number,operator:getAddress(a.operator).toLowerCase()};
}
// Signed request only. No provider call or wallet creation.
export async function requestStandardGasWallet({pool,provider,vault,routerContract,input,sessionOwner,env=process.env,now=Math.floor(Date.now()/1000)}){
 try{
  if(!input||Object.keys(input).sort().join(",")!=="agentId,expiresAt,signature")throw deny();
  const c=config(env,address(sessionOwner),input.agentId);auth(c,input.expiresAt,input.signature,now);
  await verifyChain({provider,vault,c,routerContract});
  const {rowCount}=await pool.query("INSERT INTO nevo_robinhood.standard_gas_wallets(agent_id,owner,vault,router,router_code_hash,request_id,key_ring,expires_at,signature) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(agent_id) DO UPDATE SET expires_at=excluded.expires_at,signature=excluded.signature WHERE standard_gas_wallets.state='requested' AND standard_gas_wallets.request_id=excluded.request_id AND standard_gas_wallets.owner=excluded.owner AND standard_gas_wallets.vault=excluded.vault AND standard_gas_wallets.router=excluded.router AND standard_gas_wallets.router_code_hash=excluded.router_code_hash AND standard_gas_wallets.key_ring=excluded.key_ring AND standard_gas_wallets.expires_at<excluded.expires_at",[c.agentId,c.owner,c.vault,c.router,c.routerCodeHash,rid(c),c.keyRing,input.expiresAt,input.signature.toLowerCase()]);
  return {agentId:c.agentId,status:rowCount===1?"requested":"unchanged",paymentAuthorized:false,broadcast:false};
 }catch{throw deny();}
}
function checkRow(row,c){
 if(!row||String(row.agent_id)!==c.agentId||row.owner!==c.owner||row.vault!==c.vault||row.router!==c.router||row.router_code_hash!==c.routerCodeHash||row.request_id!==rid(c)||row.key_ring!==c.keyRing)throw deny();
}
async function checkDistinct(client,wallet,ref){
 const {rows:[r]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests WHERE operator_address=$1 OR key_version_resource=$2) AS conflict",[wallet,ref]);
 if(r?.conflict!==false)throw deny();
}
// Isolated provisioning adapter only. Must be explicitly enabled for one agent.
// Existing provider may incur key creation fees; no provider is selected by default.
// No route, scheduler, raw private key, funding or signing permission.
export async function provisionStandardGasWallet({pool,provider,vault,routerContract,agentId,adapter,env=process.env,clock=()=>Math.floor(Date.now()/1000)}){
 if(!validAgent(agentId)||typeof adapter?.createOrGet!=="function")throw deny();
 const client=await pool.connect();
 try{
  await client.query("BEGIN");await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows:[row]}=await client.query("SELECT * FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1 FOR UPDATE",[agentId]);
  const c=config(env,address(row?.owner),agentId);checkRow(row,c);
  if(row.state==="provisioned"){await client.query("COMMIT");return {agentId,status:"unchanged",paymentAuthorized:false,broadcast:false};}
  if(row.state!=="requested")throw deny();
  auth(c,Number(row.expires_at),row.signature,clock());await verifyChain({provider,vault,c,routerContract});
  const expected=resource(c),key=await adapter.createOrGet({chainId:4663,agentId,owner:c.owner,vaultAddress:c.vault,requestId:rid(c),keyRing:c.keyRing});
  if(!key||Object.keys(key).sort().join(",")!=="address,keyRef,keyVersionResource"||key.keyRef!==expected.keyRef||key.keyVersionResource!==expected.keyVersionResource)throw deny();
  const gasWallet=address(key.address);
  await checkDistinct(client,gasWallet,expected.keyVersionResource);
  auth(c,Number(row.expires_at),row.signature,clock());await verifyChain({provider,vault,c,gasWallet,routerContract});
  const saved=await client.query("UPDATE nevo_robinhood.standard_gas_wallets SET state='provisioned',gas_wallet=$2,key_ref=$3,key_version_resource=$4 WHERE agent_id=$1 AND state='requested'",[agentId,gasWallet,expected.keyRef,expected.keyVersionResource]);
  if(saved.rowCount!==1)throw deny();
  await client.query("COMMIT");return {agentId,status:"provisioned",gasWallet,paymentAuthorized:false,broadcast:false};
 }catch{await client.query("ROLLBACK").catch(()=>{});throw deny();}finally{client.release();}
}
// Internal lookup; do not expose resource identity to a public route.
export async function readStandardGasWallet({pool,provider,vault,routerContract,agentId,sessionOwner,env=process.env}){
 try{
  const c=config(env,address(sessionOwner),agentId);
  const {rows:[r]}=await pool.query("SELECT * FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1 AND owner=$2 AND state='provisioned'",[agentId,c.owner]);checkRow(r,c);
  const expected=resource(c),gasWallet=address(r.gas_wallet);
  if(r.state!=="provisioned"||r.key_ref!==expected.keyRef||r.key_version_resource!==expected.keyVersionResource)throw deny();
  const chain=await verifyChain({provider,vault,c,gasWallet,routerContract});await checkDistinct(pool,gasWallet,expected.keyVersionResource);
  return {binding:{...c,chainId:4663,state:"provisioned",gasWallet,requestId:rid(c),...expected},checkedBlock:chain.block,vaultOperator:chain.operator,paymentAuthorized:false,broadcast:false};
 }catch{throw deny();}
}

// Owner dashboard diagnostics are independent of provisioning flags. No key
// resource, consent signature or configuration secret is returned.
export async function standardGasWalletStatus({pool,provider,vault,agentId,sessionOwner,env=process.env}){
 const base={status:"unavailable",gasWallet:null,gasBalanceWei:null,providerConfigured:false,provisioningAvailable:false,paymentAuthorized:false,broadcast:false};
 try{
 const owner=address(sessionOwner);
 if(!validAgent(agentId)||(await provider.getNetwork()).chainId!==4663n)throw deny();
 const head=await provider.getBlock("latest"),a=await vault.agents(agentId,{blockTag:head.number});
 if(!head?.hash||address(a.owner)!==owner)throw deny();
 const {rows:[schema]}=await pool.query("SELECT to_regclass('nevo_robinhood.standard_gas_wallets') IS NOT NULL AS present");
 const providerConfigured=ring.test(env.STANDARD_GAS_KEY_RING||"");
 if(!schema?.present)return {...base,providerConfigured,status:"schema_unavailable"};
 const {rows:[row]}=await pool.query("SELECT state,gas_wallet FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1 AND owner=$2",[agentId,owner]);
 let result={...base,providerConfigured,status:row?.state==="requested"?"request_pending":"not_requested"};
 if(row?.state==="provisioned"){
  const wallet=address(row.gas_wallet);
  if(wallet===owner||await provider.getCode(wallet,head.number)!=="0x")throw deny();
  const balance=await provider.getBalance(wallet,head.number);
  if(typeof balance!=="bigint"||balance<0n)throw deny();
  result={...base,providerConfigured,status:"provisioned_unverified",gasWallet:wallet,gasBalanceWei:String(balance)};
 }
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
 return result;
 }catch{return base;}
}
