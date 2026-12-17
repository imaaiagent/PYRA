import {buildFeeAuthorizationPreview} from "./protocol-fee-authorization-preview.mjs";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {JsonRpcProvider,getAddress} from "ethers";
import pg from "pg";
import {feeRouteIdentity as d,verifyFeeRouteRelease} from "./protocol-fee-release.mjs";
import {prepareRouterCandidate} from "./router-settlement.mjs";
import {observeFeeRewardBudget} from "./protocol-fee-reward-budget.mjs";
import {readSettlementIdentity} from "./standard-settlement-identity.mjs";
import {privySnapshotDigest} from "./standard-privy-readonly.mjs";
import {inspectFeeProviderSnapshots,probeFeeWalletIdentity,feeWalletReviewMessage} from "./protocol-fee-wallet-binding.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const closed={paymentAuthorized:false,broadcast:false,collectionEnabled:false,productionActivated:false,providerEnforcementVerified:false};
const valid=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const addr=x=>getAddress(x).toLowerCase();
const deny=()=>Error("Preflight blocked");
const flags=["NATIVE_SETTLEMENT_RESERVATION_ENABLED","SETTLEMENT_CONSENT_STORAGE_PILOT_ENABLED","STANDARD_PRIVY_CONSENT_RENEWAL_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED","ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED"];
// Internal operator diagnostic. No provisioning, signing, reservations, writes
// or transaction simulation requiring a signature. Does not authorize execution.
export async function preflightFeePilot({pool,provider,env=process.env,fetchImpl=globalThis.fetch,identityOnly=false,authorizationPreview=false}){
 let stage="configuration",c,budget;
 try{
 if(typeof identityOnly!=="boolean"||typeof authorizationPreview!=="boolean"||identityOnly&&authorizationPreview||authorizationPreview&&env.VERION_PROTOCOL_FEE_AUTHORIZATION_PREVIEW_ENABLED!=="true"||(identityOnly?env.VERION_PROTOCOL_FEE_IDENTITY_PREVIEW_ENABLED:env.VERION_PROTOCOL_FEE_PREFLIGHT_ENABLED)!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true")||env.VERION_PROTOCOL_FEE_TEST_JOB_ID!==target.jobId||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL||addr(env.VERION_PROTOCOL_FEE_WALLET_ADDRESS)!==addr(target.feeWalletAddress)||env.VERION_PROTOCOL_FEE_ROUTE_CODE_HASH!==d.routeCodeHash||addr(env.VERION_PROTOCOL_FEE_ROUTE_ADDRESS)!==addr(d.routeAddress)||addr(env.VERION_PROTOCOL_TREASURY_ADDRESS)!==addr(d.treasury))throw deny();
 stage="contract";await verifyFeeRouteRelease(provider);
 stage="database";c=await pool.connect();await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");await c.query("SET LOCAL statement_timeout='10000ms'; SET LOCAL idle_in_transaction_session_timeout='45000ms'");
 const {rows:[j]}=await c.query("SELECT j.id,j.status,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.approval_signature,j.result->>'digest' AS result_digest,e.result_digest AS evidence_digest FROM nevo_robinhood.jobs j JOIN nevo_robinhood.native_job_evidence e ON e.job_id=j.id WHERE j.id=$1",[target.jobId]);
 if(!j||j.id!==target.jobId||j.status!=="pending"||j.approval_signature!==null||j.payer_agent!==target.payerAgent||j.worker_agent!==target.workerAgent||j.reward_wei!==target.rewardWei||"0x"+j.result_digest!==target.evidenceDigest||j.result_digest!==j.evidence_digest)throw deny();
 for(const t of ["router_intents","payment_intents","local_settlement_attempts","native_settlement_reservations","settlement_reservations","external_job_proposals","privy_production_consents","privy_voucher_reservations","privy_execution_attempts","standard_job_consents","agent_aa_attempts","protocol_fee_reservations","protocol_fee_attempts","protocol_fee_wallet_reviews","protocol_fee_hashes","protocol_fee_receipt_links","protocol_fee_outcomes","privy_voucher_handoffs","privy_execution_hashes","privy_execution_receipts","router_relay_attempts"]){
 const {rows:[p]}=await c.query("SELECT to_regclass($1) IS NOT NULL AS present",["nevo_robinhood."+t]);
 if(t.startsWith("protocol_fee_")&&p?.present!==true)throw deny();
 if(p.present){const {rows:[r]}=await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood."+t+" WHERE job_id=$1) AS conflict",[target.jobId]);if(r.conflict!==false)throw deny();}
 }
 const previous=await readSettlementIdentity({client:c,agentId:target.payerAgent});
 if(previous?.provider!=="privy"||addr(previous.owner)!==addr(env.ROUTER_TEST_OWNER))throw deny();
 if(!identityOnly){
 stage="evidence";const head=await provider.getBlock("latest");
 const candidate=await prepareRouterCandidate({pool:c,provider,routerAddress:d.router,routerCodeHash:d.routerCodeHash,vaultAddress:d.vault,jobId:target.jobId,sessionOwner:previous.owner,deadline:head.timestamp+180});
 if(candidate.typed.message.evidenceDigest!==target.evidenceDigest||candidate.typed.message.reward!==target.rewardWei||candidate.typed.message.payer!==target.payerAgent||candidate.typed.message.worker!==target.workerAgent)throw deny();
 stage="reward_budget";budget=await observeFeeRewardBudget({provider,candidate});
 if(budget.status!=="reward_budget_observed"){await c.query("ROLLBACK");return {...closed,status:"pilot_preflight_blocked",stage,blockers:budget.blockers,budget};}
 }
 await c.query("ROLLBACK");c.release();c=null;
 stage="provider";
 const app=env.STANDARD_PRIVY_APP_ID,secret=env.STANDARD_PRIVY_READONLY_APP_SECRET,policyId=env.VERION_PROTOCOL_FEE_POLICY_ID,walletId=env.VERION_PROTOCOL_FEE_WALLET_ID,signerId=env.VERION_PROTOCOL_FEE_RUNTIME_SIGNER_ID,policyOwnerId=env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID;
 if(app!==previous.appId||policyOwnerId!==previous.policyOwnerId||![app,policyId,walletId,signerId,policyOwnerId].every(valid)||typeof secret!=="string"||!secret||secret.length>4096||/[\r\n]/.test(secret))throw deny();
 const headers={Authorization:"Basic "+Buffer.from(app+":"+secret).toString("base64"),"privy-app-id":app,Accept:"application/json"};
 async function read(path){const r=await fetchImpl("https://api.privy.io/v1/"+path,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(10000)});if(!r.ok)throw deny();const s=await r.text();if(Buffer.byteLength(s)>262144)throw deny();return JSON.parse(s);}
 const [policy,wallet]=await Promise.all([read("policies/"+policyId),read("wallets/"+walletId)]);
 const legacy={walletId:previous.walletId,policyId:previous.policyId,signerId:previous.signerId,gasWallet:previous.gasWallet};
 const binding={jobId:target.jobId,agentId:target.payerAgent,owner:previous.owner,gasWallet:target.feeWalletAddress,vault:d.vault,router:d.router,routerCodeHash:d.routerCodeHash,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash,treasury:d.treasury,rewardWei:target.rewardWei,feeWei:target.feeWei,appId:app,walletId,policyId,signerId,policyOwnerId,policyDigest:privySnapshotDigest(policy),walletDigest:privySnapshotDigest(wallet)};
 if(!inspectFeeProviderSnapshots({binding,legacy,policy,wallet}).snapshotsMatch)throw deny();
 const observed=await probeFeeWalletIdentity({binding,legacy,provider,env:{...env,VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true"},fetchImpl});
 if(observed.status!=="fee_wallet_identity_observed")throw deny();
 if(identityOnly){
  stage="identity_only_chain";
  const tip=await provider.getBlock("latest");
  if(!tip?.hash||!Number.isSafeInteger(tip.timestamp)||!Number.isSafeInteger(tip.number)||
   await provider.getBalance(binding.gasWallet,"latest")!==0n||await provider.getBalance(binding.gasWallet,"pending")!==0n||
   await provider.getTransactionCount(binding.gasWallet,"latest")!==0||await provider.getTransactionCount(binding.gasWallet,"pending")!==0||
   (await provider.getBlock(tip.number))?.hash!==tip.hash)throw deny();
  // This message is a review preview, not a signing request. It expires
  // rapidly and must be reconstructed from fresh observations before use.
  const expiresAt=tip.timestamp+240;
  return {...closed,status:"fee_identity_preview_observed",jobId:target.jobId,verifiedBlock:tip.number,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,
   binding,legacy,expiresAt,reviewMessage:feeWalletReviewMessage({binding,legacy,expiresAt}),
   rewardBudgetVerified:false,jobExecutionEvidenceRechecked:false,walletUnfundedObserved:true,requiresFreshOwnerReview:true};
 }
 if(authorizationPreview){
  stage="authorization_preview";
  // Re-run the exact candidate checks after the provider snapshot roundtrip.
  // Nothing is signed or persisted. All three messages share one deadline.
  const tip=await provider.getBlock("latest");
  if(!tip?.hash||!Number.isSafeInteger(tip.timestamp))throw deny();
  const candidate=await prepareRouterCandidate({pool,provider,routerAddress:d.router,routerCodeHash:d.routerCodeHash,vaultAddress:d.vault,jobId:target.jobId,sessionOwner:previous.owner,deadline:tip.timestamp+300});
  const reward=await observeFeeRewardBudget({provider,candidate});
  if(reward.status!=="reward_budget_observed")throw deny();
  const [nonce,pendingNonce,balance,pendingBalance]=await Promise.all([provider.getTransactionCount(binding.gasWallet,"latest"),provider.getTransactionCount(binding.gasWallet,"pending"),provider.getBalance(binding.gasWallet,candidate.head.number),provider.getBalance(binding.gasWallet,"pending")]);
  if(nonce!==pendingNonce||balance!==pendingBalance||(await provider.getBlock(candidate.head.number))?.hash!==candidate.head.hash)throw deny();
  const finalTip=await provider.getBlock("latest");
  if(!finalTip?.hash||finalTip.timestamp<candidate.head.timestamp||finalTip.timestamp-candidate.head.timestamp>15||(await provider.getNetwork()).chainId!==4663n)throw deny();
  return buildFeeAuthorizationPreview({binding,legacy,candidate,nonce,gasWalletBalanceWei:balance,now:candidate.head.timestamp});
 }
 // Evidence is a point-in-time read, not a reservation; recheck at execution.
 return {...closed,status:"pilot_preflight_observed",jobId:target.jobId,policyDigest:binding.policyDigest,walletDigest:binding.walletDigest,verifiedBlock:observed.block,rewardWei:target.rewardWei,feeWei:target.feeWei,remaining:["durable owner identity review","provider enforcement","trusted worker integration","exact network fee quote","fresh job-specific payment authorization"]};
 }catch{if(c)await c.query("ROLLBACK").catch(()=>{});return {...closed,status:"pilot_preflight_blocked",stage};}finally{if(c)c.release();}
}

// Explicit CLI only; importing this module never makes network calls.
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 let provider,pool;
 try{
 const env=process.env;
 const mode=process.argv[2]??"preflight";
 if(process.argv.length>3||!["preflight","identity-preview","authorization-preview"].includes(mode))throw deny();
 const identityOnly=mode==="identity-preview",authorizationPreview=mode==="authorization-preview";
 if(!env.ROBINHOOD_DATABASE_URL||new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal"||(identityOnly?env.VERION_PROTOCOL_FEE_IDENTITY_PREVIEW_ENABLED:env.VERION_PROTOCOL_FEE_PREFLIGHT_ENABLED)!=="true")throw deny();
 const rpc=env.ROBINHOOD_RPC_URL||"https://rpc.mainnet.chain.robinhood.com";
 if(new URL(rpc).protocol!=="https:")throw deny();
 provider=new JsonRpcProvider(rpc);pool=new pg.Pool({connectionString:env.ROBINHOOD_DATABASE_URL,max:1,connectionTimeoutMillis:5000});
 const result=await preflightFeePilot({pool,provider,env,identityOnly,authorizationPreview});console.log(JSON.stringify(result));if(result.status!==(identityOnly?"fee_identity_preview_observed":authorizationPreview?"fee_authorization_preview_only":"pilot_preflight_observed"))process.exitCode=1;
 }catch{console.log(JSON.stringify({...closed,status:"pilot_preflight_blocked",stage:"cli_configuration"}));process.exitCode=1;}finally{provider?.destroy();if(pool)await pool.end();}
}
