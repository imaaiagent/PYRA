import {Contract,getAddress,keccak256,verifyMessage,ZeroAddress} from "ethers";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {manualPrivyReviewMessage} from "./standard-privy-manual-review.mjs";
import {standardPrivyExternalId} from "./standard-privy-sign-only.mjs";
import {probePrivyPolicy} from "./standard-privy-policy-probe.mjs";
import {probePrivyWallet} from "./standard-privy-wallet-probe.mjs";
const addr=x=>getAddress(x).toLowerCase();
const base={mode:"read_only",paymentAuthorized:false,broadcast:false,executionReady:false,mainnetFeeBoundVerified:false};
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
const vaultAbi=["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"];
const gasAbi=["function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function gasBalances(uint256) view returns(uint256)","function recipientAllowed(uint256,uint256,uint256) view returns(bool)"];
const remaining=(cap,spent)=>{if(typeof cap!=="bigint"||typeof spent!=="bigint"||spent<0n||cap<spent)throw Error("invalid quota");return cap-spent;};
const min=(...v)=>v.reduce((a,b)=>a<b?a:b);
export function remainingPolicyCaps({agent,policy,timestamp}){
 const today=BigInt(timestamp)/86400n,t=policy.terms;
 if(t.maxPayment<=0n||agent.maxPayment<=0n||agent.balance<0n)throw Error("invalid quota");
 const total=remaining(t.totalLimit,policy.spentTotal);
 const daily=min(remaining(t.dailyLimit,policy.day===today?policy.spentToday:0n),remaining(agent.dailyLimit,agent.day===today?agent.spent:0n),total,agent.balance);
 return {maxPaymentWei:String(min(t.maxPayment,agent.maxPayment,daily)),dailyRemainingWei:String(daily),totalRemainingWei:String(total),vaultBalanceWei:String(agent.balance)};
}
// A revoked or expired policy is a normal maintenance state, not a failed
// identity audit. Never grant capacity from an inactive policy.
export function inspectPrivyRouterPolicy({agent,policy,gasPolicy,escrow,balance,nonce,pending,timestamp,owner,expectedVerifier}){
 const policyOwner=addr(policy.owner),verifier=addr(policy.terms.verifier);
 if(policyOwner!==addr(owner)&&policyOwner!==ZeroAddress)throw Error("policy owner mismatch");
 const revoked=policyOwner===ZeroAddress,expired=BigInt(timestamp)>=policy.terms.expiresAt,verifierMatches=verifier===addr(expectedVerifier);
 const blockers=[];
 if(revoked)blockers.push("router_policy_revoked");
 if(expired)blockers.push("router_policy_expired");
 if(!verifierMatches)blockers.push("router_verifier_mismatch");
 const inactive=revoked||expired||!verifierMatches;
 const caps=inactive?{maxPaymentWei:"0",dailyRemainingWei:"0",totalRemainingWei:"0",vaultBalanceWei:String(agent.balance)}:remainingPolicyCaps({agent,policy,timestamp});
 if(gasPolicy.bounty!==0n||addr(gasPolicy.relayer)!==ZeroAddress)blockers.push("legacy_gas_relayer_enabled");
 if(escrow>0n)blockers.push("unused_escrow_owner_review");
 if(balance===0n)blockers.push("gas_wallet_unfunded");
 if(nonce!==pending)blockers.push("pending_nonce");
 if(caps.maxPaymentWei==="0")blockers.push("no_remaining_reward_capacity");
 return {policyRevoked:revoked,policyExpired:expired,verifierMatches,caps,blockers};
}
export async function auditPrivySettlement({pool,provider,env=process.env,contractFactory=(a,abi)=>new Contract(a,abi,provider),policyProbe=probePrivyPolicy,walletProbe=probePrivyWallet}={}){
 let stage="gate";
 try{
 if(env.STANDARD_PRIVY_SETTLEMENT_AUDIT_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||flags.some(k=>env[k]==="true"))return {...base,status:"disabled"};
 const agentId=env.ROUTER_TEST_PAYER_AGENT_ID,owner=addr(env.ROUTER_TEST_OWNER),vault=addr(env.ROBINHOOD_VAULT_ADDRESS),router=addr(env.ROUTER_ADDRESS),gasWallet=addr(env.STANDARD_PRIVY_TEST_WALLET_ADDRESS),appId=env.STANDARD_PRIVY_APP_ID,walletId=env.STANDARD_PRIVY_TEST_WALLET_ID,policyId=env.STANDARD_PRIVY_TEST_POLICY_ID,signerId=env.STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID,policyOwnerId=env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID,routerCodeHash=env.ROUTER_CODE_HASH,policyDigest=env.STANDARD_PRIVY_REVIEWED_POLICY_DIGEST,walletDigest=env.STANDARD_PRIVY_REVIEWED_WALLET_DIGEST;
 if(!/^[1-9][0-9]{0,77}$/.test(agentId||"")||agentId!==env.STANDARD_PRIVY_TEST_AGENT_ID||new Set([owner,vault,router,gasWallet]).size!==4||[owner,vault,router,gasWallet].includes(ZeroAddress)||![appId,walletId,policyId,signerId,policyOwnerId].every(x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x))||signerId===policyOwnerId||![routerCodeHash,policyDigest,walletDigest].every(x=>/^0x[0-9a-f]{64}$/.test(x||"")))return {...base,status:"configuration_mismatch"};
 const b={agentId,owner,vault,router,routerCodeHash,gasWallet,appId,walletId,policyId,policyDigest,walletDigest,signerId,policyOwnerId};b.internalReference=standardPrivyExternalId(b);
 stage="journal";
 const c=await pool.connect();let row,activity;
 try{
 await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");await c.query("SET LOCAL statement_timeout='5000ms'");
 row=(await c.query("SELECT * FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=$1",[agentId])).rows[0];
 activity=(await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1 OR gas_wallet=$2) AS kms, EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests WHERE agent_id=$1 OR operator_address=$2) AS legacy_identity, EXISTS(SELECT 1 FROM nevo_robinhood.jobs WHERE status='approved') AS approved, EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE status='reserved') AS router, EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE status IN ('prepared','signed','submitted','uncertain')) AS legacy, EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')) AS local",[agentId,gasWallet])).rows[0];
 const aa=(await c.query("SELECT to_regclass('nevo_robinhood.agent_aa_attempts') IS NOT NULL AS present")).rows[0].present;
 activity.aa=aa?(await c.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_attempts) AS present")).rows[0].present:false;
 await c.query("COMMIT");
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
 if(!row||row.review_mode!=="manual_pilot"||row.owner!==owner||row.vault!==vault||row.router!==router||row.router_code_hash!==routerCodeHash||row.gas_wallet!==gasWallet||row.app_id!==appId||row.wallet_id!==walletId||row.policy_id!==policyId||row.policy_digest!==policyDigest||row.wallet_digest!==walletDigest||row.runtime_signer_id!==signerId||row.policy_owner_id!==policyOwnerId||row.external_id!==b.internalReference||!Number.isSafeInteger(Number(row.expires_at))||addr(verifyMessage(manualPrivyReviewMessage(b,Number(row.expires_at)),row.signature))!==owner)return {...base,status:"owner_review_mismatch"};
 if(Object.values(activity).some(x=>x!==false))return {...base,status:"conflicting_activity",activity};
 stage="provider";
 const [pr,wr]=await Promise.all([policyProbe({provider,env:{...env,STANDARD_PRIVY_POLICY_PROBE_ENABLED:"true"}}),walletProbe({provider,env:{...env,STANDARD_PRIVY_WALLET_PROBE_ENABLED:"true"}})]);
 if(pr.rulesMatch!==true||pr.ownerMatches!==true||pr.policyDigest!==policyDigest||wr.identityMatches!==true||wr.ownerMatches!==true||wr.policyMatches!==true||wr.signerMatches!==true||wr.unexported!==true||wr.active!==true||wr.notImported!==true||wr.externalIdPresent!==false||wr.walletDigest!==walletDigest)return {...base,status:"provider_snapshot_mismatch"};
 stage="chain";
 if((await provider.getNetwork()).chainId!==4663n)throw Error("wrong chain");
 const head=await provider.getBlock("latest");if(!head?.hash||!Number.isSafeInteger(head.timestamp))throw Error("missing block");
 const at={blockTag:head.number},v=contractFactory(vault,vaultAbi),r=contractFactory(router,[...ROUTER_ABI,...gasAbi]);
 const [a,p,g,escrow,linked]=await Promise.all([v.agents(agentId,at),r.policy(agentId,at),r.gasPolicies(agentId,at),r.gasBalances(agentId,at),r.vault(at)]);
 if(addr(a.owner)!==owner||addr(a.operator)!==router||addr(linked)!==vault||keccak256(await provider.getCode(router,head.number))!==routerCodeHash||await provider.getCode(gasWallet,head.number)!=="0x")throw Error("chain binding");
 const balance=await provider.getBalance(gasWallet,head.number),nonce=await provider.getTransactionCount(gasWallet,"latest"),pending=await provider.getTransactionCount(gasWallet,"pending");
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("chain changed");
 const policyState=inspectPrivyRouterPolicy({agent:a,policy:p,gasPolicy:g,escrow,balance,nonce,pending,timestamp:head.timestamp,owner,expectedVerifier:env.ROUTER_VERIFIER_ADDRESS});
 const blockers=["privy_settlement_path_not_integrated","exact_job_authorization_required","mainnet_full_fee_bound_not_verified",...policyState.blockers];
 return {...base,status:"reviewed_binding_observed",agentId,ownerReviewVerified:true,providerSnapshotsMatch:true,providerPolicyEnforcementVerified:false,block:head.number,epoch:String(p.epoch),policyExpiresAt:String(p.terms.expiresAt),policyRevoked:policyState.policyRevoked,policyExpired:policyState.policyExpired,verifierMatches:policyState.verifierMatches,gasWalletBalanceWei:String(balance),gasBountyWei:String(g.bounty),legacyGasEscrowWei:String(escrow),caps:policyState.caps,blockers};
 }catch{return {...base,status:"audit_unavailable",stage};}
}
