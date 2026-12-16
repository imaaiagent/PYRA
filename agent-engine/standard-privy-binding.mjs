import {getAddress,ZeroAddress,verifyMessage,keccak256} from "ethers";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
const deny=()=>Error("Privy wallet review unavailable or rejected");
const address=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw deny();return a;};
const id=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const fields=["chainId","agentId","owner","vault","router","routerCodeHash","gasWallet","appId","walletId","policyId","policyDigest","externalId","expiresAt"];
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
export function standardPrivyReviewMessage(b){
 if(!b||Object.keys(b).sort().join(",")!==[...fields].sort().join(",")||b.chainId!==4663||!id(b.appId)||!id(b.walletId)||!id(b.policyId)||!hash(b.policyDigest)||!hash(b.routerCodeHash)||!Number.isSafeInteger(b.expiresAt)||b.expiresAt<=0||b.externalId!==standardPrivyExternalId(b))throw deny();
 const roles=[b.owner,b.vault,b.router,b.gasWallet].map(address);
 if(new Set(roles).size!==4)throw deny();
 return ["VERION Privy wallet identity review v1","Chain: 4663","Agent: "+b.agentId,"Owner: "+roles[0],"Vault: "+roles[1],"Router: "+roles[2],"Router runtime hash: "+b.routerCodeHash,"Gas wallet: "+roles[3],"App: "+b.appId,"Wallet: "+b.walletId,"Policy: "+b.policyId,"Proposed policy digest: "+b.policyDigest,"External ID: "+b.externalId,"Expiry: "+b.expiresAt,"Review only. No key creation, funding, signing, spending or policy authorization."].join("\n");
}
export async function saveStandardPrivyReviewLocal({pool,provider,vault,routerContract,binding:b,signature,sessionOwner,env={},now=Math.floor(Date.now()/1000)}){
 try{
 const message=standardPrivyReviewMessage(b),owner=address(sessionOwner);
 if(env.STANDARD_PRIVY_BINDING_REVIEW_ENABLED!=="true"||env.STANDARD_AGENT_LOCAL_TEST!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||flags.some(k=>env[k]==="true")||env.STANDARD_PRIVY_TEST_AGENT_ID!==b.agentId||env.STANDARD_PRIVY_APP_ID!==b.appId||env.STANDARD_PRIVY_TEST_POLICY_ID!==b.policyId||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").some(x=>x.trim().toLowerCase()===owner)||provider._getConnection().url!=="http://127.0.0.1:18545"||!Number.isSafeInteger(now)||b.expiresAt<=now||b.expiresAt>now+300||address(b.owner)!==owner||address(verifyMessage(message,signature))!==owner)throw deny();
 if((await provider.getNetwork()).chainId!==4663n||address(await vault.getAddress())!==address(b.vault)||address(await routerContract.getAddress())!==address(b.router))throw deny();
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const head=await provider.getBlock("latest"),at={blockTag:head.number};
 const a=await vault.agents(b.agentId,at);
 if(!head.hash||address(a.owner)!==owner||![ZeroAddress,address(b.router)].includes(getAddress(a.operator).toLowerCase())||address(await routerContract.vault(at))!==address(b.vault)||keccak256(await provider.getCode(b.router,head.number))!==b.routerCodeHash||await provider.getCode(b.gasWallet,head.number)!=="0x"||(await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
 await c.query("INSERT INTO nevo_robinhood.standard_privy_wallet_reviews(agent_id,owner,vault,router,router_code_hash,gas_wallet,app_id,wallet_id,policy_id,policy_digest,external_id,signature,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",[b.agentId,owner,address(b.vault),address(b.router),b.routerCodeHash,address(b.gasWallet),b.appId,b.walletId,b.policyId,b.policyDigest,b.externalId,signature.toLowerCase(),b.expiresAt]);
 await c.query("COMMIT");
 return {status:"review_saved_local",agentId:b.agentId,providerVerified:false,paymentAuthorized:false,broadcast:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
 }catch{throw deny();}
}
