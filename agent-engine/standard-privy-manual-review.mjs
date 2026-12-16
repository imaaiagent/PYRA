import {readFile} from "node:fs/promises";
import {getAddress,ZeroAddress,verifyMessage,keccak256,Contract} from "ethers";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
const deny=()=>Error("Manual Privy review unavailable");
const address=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw deny();return a;};
const identifier=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
function paused(env){if(env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_AGENT_LOCAL_TEST==="true"||flags.some(k=>env[k]==="true"))throw deny();}
function configuration(env,agentId,sessionOwner){
 paused(env);
 const owner=address(sessionOwner);
 if(env.STANDARD_PRIVY_MANUAL_REVIEW_ENABLED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||agentId!==env.STANDARD_PRIVY_TEST_AGENT_ID||!/^([1-9][0-9]{0,77})$/.test(agentId)||BigInt(agentId)>=2n**256n||owner!==address(env.ROUTER_TEST_OWNER)||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").some(x=>x.trim().toLowerCase()===owner))throw deny();
 const b={agentId,owner,vault:address(env.ROBINHOOD_VAULT_ADDRESS),router:address(env.ROUTER_ADDRESS),routerCodeHash:env.ROUTER_CODE_HASH,gasWallet:address(env.STANDARD_PRIVY_TEST_WALLET_ADDRESS),appId:env.STANDARD_PRIVY_APP_ID,walletId:env.STANDARD_PRIVY_TEST_WALLET_ID,policyId:env.STANDARD_PRIVY_TEST_POLICY_ID,policyDigest:env.STANDARD_PRIVY_REVIEWED_POLICY_DIGEST,walletDigest:env.STANDARD_PRIVY_REVIEWED_WALLET_DIGEST,signerId:env.STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID,policyOwnerId:env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID};
 if(![b.appId,b.walletId,b.policyId,b.signerId,b.policyOwnerId].every(identifier)||b.signerId===b.policyOwnerId||![b.routerCodeHash,b.walletDigest,b.policyDigest].every(hash)||new Set([b.owner,b.vault,b.router,b.gasWallet]).size!==4)throw deny();
 return {...b,internalReference:standardPrivyExternalId(b)};
}
export function manualPrivyReviewMessage(b,expiresAt){
 return ["VERION manual gas wallet identity review v1","Chain: 4663","Agent: "+b.agentId,"Owner: "+b.owner,"Vault: "+b.vault,"Router: "+b.router,"Router runtime hash: "+b.routerCodeHash,"Gas wallet: "+b.gasWallet,"App: "+b.appId,"Wallet: "+b.walletId,"Policy: "+b.policyId,"Reviewed policy snapshot: "+b.policyDigest,"Reviewed wallet snapshot: "+b.walletDigest,"Policy admin ID: "+b.policyOwnerId,"Runtime signer ID: "+b.signerId,"Internal reference: "+b.internalReference,"Provider external ID: absent (manual pilot)","Expiry: "+expiresAt,"Review only. No funding, spending, policy change, signing authority or payment authorization."].join("\n");
}
async function verifyChain({provider,vault,routerContract,b}){
 if((await provider.getNetwork()).chainId!==4663n||address(await vault.getAddress())!==b.vault)throw deny();
 const head=await provider.getBlock("latest");if(!head?.hash||!Number.isSafeInteger(head.number))throw deny();
 const at={blockTag:head.number},a=await vault.agents(b.agentId,at),router=routerContract??new Contract(b.router,["function vault() view returns(address)"],provider);
 if(address(a.owner)!==b.owner||address(a.operator)!==b.router||address(await router.getAddress())!==b.router||address(await router.vault(at))!==b.vault||keccak256(await provider.getCode(b.router,head.number))!==b.routerCodeHash||await provider.getCode(b.gasWallet,head.number)!=="0x"||(await provider.getBlock(head.number))?.hash!==head.hash)throw deny();
}
export async function readManualPrivyReview({pool,provider,vault,routerContract,agentId,sessionOwner,env=process.env,now=Math.floor(Date.now()/1000)}){
 const b=configuration(env,agentId,sessionOwner);await verifyChain({provider,vault,routerContract,b});
 const {rows:[r]}=await pool.query("SELECT owner,gas_wallet,review_mode,wallet_id,policy_digest,wallet_digest,runtime_signer_id,policy_owner_id FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=$1",[agentId]);
 if(r){if(r.owner!==b.owner||r.gas_wallet!==b.gasWallet||r.review_mode!=="manual_pilot"||r.wallet_id!==b.walletId||r.policy_digest!==b.policyDigest||r.wallet_digest!==b.walletDigest||r.runtime_signer_id!==b.signerId||r.policy_owner_id!==b.policyOwnerId)throw deny();return {status:"review_saved",gasWallet:b.gasWallet,paymentAuthorized:false,broadcast:false};}
 const expiresAt=now+240;
 return {status:"review_available",gasWallet:b.gasWallet,expiresAt,message:manualPrivyReviewMessage(b,expiresAt),paymentAuthorized:false,broadcast:false};
}
export async function saveManualPrivyReview({pool,provider,vault,routerContract,agentId,sessionOwner,input,env=process.env,clock=()=>Math.floor(Date.now()/1000)}){
 const b=configuration(env,agentId,sessionOwner),now=clock(),expiresAt=input?.expiresAt,signature=input?.signature;
 if(Object.keys(input??{}).sort().join(",")!=="expiresAt,signature"||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt>now+300||!/^0x[0-9a-f]{130}$/i.test(signature||"")||address(verifyMessage(manualPrivyReviewMessage(b,expiresAt),signature))!==b.owner)throw deny();
 const c=await pool.connect();
 try{await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await verifyChain({provider,vault,routerContract,b});if(clock()>=expiresAt)throw deny();
 await c.query("INSERT INTO nevo_robinhood.standard_privy_wallet_reviews(agent_id,owner,vault,router,router_code_hash,gas_wallet,app_id,wallet_id,policy_id,policy_digest,external_id,signature,expires_at,review_mode,wallet_digest,runtime_signer_id,policy_owner_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'manual_pilot',$14,$15,$16)",[agentId,b.owner,b.vault,b.router,b.routerCodeHash,b.gasWallet,b.appId,b.walletId,b.policyId,b.policyDigest,b.internalReference,signature.toLowerCase(),expiresAt,b.walletDigest,b.signerId,b.policyOwnerId]);
 await c.query("COMMIT");return {status:"review_saved",gasWallet:b.gasWallet,paymentAuthorized:false,broadcast:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
// Explicit standalone schema installation; no auto-initialization or payment release.
export async function installManualPrivyReviewSchema({pool,provider,env=process.env}){
 const blocked=(reason,details={})=>Object.assign(Error("Privy review schema blocked"),{reviewDiagnostic:{reason,...details}});
 const activeFlags=flags.filter(k=>env[k]==="true");
 if(env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_AGENT_LOCAL_TEST==="true"||activeFlags.length)throw blocked("execution_gate",{activeFlags,paused:env.SETTLEMENT_PAUSED==="true",localTest:env.STANDARD_AGENT_LOCAL_TEST==="true"});
 if(env.STANDARD_PRIVY_REVIEW_SCHEMA_ENABLED!=="true"||env.STANDARD_PRIVY_REVIEW_SCHEMA_ACK!=="privy-review-v1")throw blocked("explicit_migration_ack_required");
 if((await provider.getNetwork()).chainId!==4663n)throw blocked("wrong_chain");
 const sql=await readFile(new URL("./standard-privy-wallet-reviews.sql",import.meta.url),"utf8"),c=await pool.connect();
 let stage="begin";
 try{await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='25s'");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["verion-robinhood-schema"]);
 stage="lock_tables";
 await c.query("LOCK TABLE nevo_robinhood.jobs,nevo_robinhood.payment_intents,nevo_robinhood.local_settlement_attempts,nevo_robinhood.router_intents,nevo_robinhood.standard_gas_wallets,nevo_robinhood.signer_provision_requests IN SHARE ROW EXCLUSIVE MODE");
 stage="check_unresolved";
 const {rows:[r]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.jobs WHERE status='approved') AS approved, EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE status='reserved') AS router, EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE status IN ('prepared','signed','submitted','uncertain')) AS legacy, EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')) AS local");
 if(!r||["approved","router","legacy","local"].some(k=>r[k]!==false))throw blocked("unresolved_settlement",{checks:Object.fromEntries(["approved","router","legacy","local"].map(k=>[k,r?.[k]!==false]))});
 stage="apply_ddl";await c.query(sql);
 stage="verify_guards";
 const {rows}=await c.query("SELECT r.relname AS table_name,t.tgname AS trigger_name,t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='nevo_robinhood' AND NOT t.tgisinternal");
 const guards=[["standard_privy_wallet_reviews","guard_privy_wallet_review"],["standard_gas_wallets","guard_privy_review_other_identity"],["signer_provision_requests","guard_privy_review_other_identity"],["router_intents","guard_privy_review_voucher"]];
 if(guards.some(([table,trigger])=>!rows.some(r=>r.table_name===table&&r.trigger_name===trigger&&["O","A"].includes(r.enabled))))throw blocked("guard_verification_failed");
 stage="commit";await c.query("COMMIT");return {status:"review_schema_applied",paymentAuthorized:false,broadcast:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});if(e.reviewDiagnostic)throw e;throw blocked("database_error",{stage,sqlstate:typeof e.code==="string"&&/^[0-9A-Z]{5}$/.test(e.code)?e.code:"unknown"});}finally{c.release();}
}
