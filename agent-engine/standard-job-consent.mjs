import {getAddress,verifyMessage,Contract} from "ethers";
import {standardAgentConsentMessage} from "./standard-agent-signing.mjs";
import {readStandardGasWallet} from "./standard-gas-wallet.mjs";
import {requireBudgetJobLocal} from "./standard-budget-store.mjs";
const addr=x=>getAddress(x).toLowerCase();
const vaultAbi=["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"];
const routerAbi=["function vault() view returns(address)","function policy(uint256) view returns(tuple(address owner,tuple(address verifier,uint256 maxPayment,uint256 dailyLimit,uint256 totalLimit,uint256 expiresAt) terms,uint256 epoch,uint256 spentTotal,uint256 spentToday,uint256 day))","function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)"];
function local(provider,env){if(env.STANDARD_AGENT_LOCAL_TEST!=="true"||env.STANDARD_AGENT_EXECUTION_ENABLED==="true"||env.ROUTER_RUNTIME_ENABLED==="true"||env.ROUTER_BROADCAST_PILOT_ENABLED==="true"||provider._getConnection().url!=="http://127.0.0.1:18545")throw Error("Standard consent pilot disabled");}
function check(c,sig,now){if(!Number.isSafeInteger(now)||c.expiresAt<=now||c.expiresAt-now>604800||addr(verifyMessage(standardAgentConsentMessage(c),sig))!==addr(c.owner))throw Error("Invalid standard owner consent");}
async function binding({client,provider,c,env}){
 const vault=new Contract(c.vault,vaultAbi,provider),router=new Contract(c.router,routerAbi,provider);
 const b=await readStandardGasWallet({pool:client,provider,vault,routerContract:router,agentId:c.payer,sessionOwner:c.owner,env});
 if(b.binding.gasWallet!==addr(c.gasWallet)||b.vaultOperator!==addr(c.router)||b.binding.routerCodeHash!==c.routerCodeHash)throw Error("Gas wallet mismatch");
 const head=await provider.getBlock("latest"),at={blockTag:head.number},p=await router.policy(c.payer,at),g=await router.gasPolicies(c.payer,at);
 if(!head.hash||addr(p.owner)!==addr(c.owner)||addr(p.terms.verifier)!==addr(c.verifier)||g.bounty!==0n||BigInt(head.timestamp)>=p.terms.expiresAt||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Standard router policy mismatch");
 return head;
}
// Local-only owner request, persisted before any verifier voucher exists.
export async function saveStandardJobConsent({pool,provider,consent:c,signature,env}){
 local(provider,env);const client=await pool.connect();
 try{
 await client.query("BEGIN");await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[j]}=await client.query("SELECT payer_agent::text,worker_agent::text,reward_wei::text,status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[c.jobId]);
 if(!j||j.status!=="pending"||j.payer_agent!==c.payer||j.worker_agent!==c.worker||j.reward_wei!==c.rewardWei)throw Error("Consent job mismatch");
 const head=await binding({client,provider,c,env});check(c,signature,head.timestamp);
 const saved=await client.query("INSERT INTO nevo_robinhood.standard_job_consents(job_id,payer_agent,consent,signature,expires_at) VALUES($1,$2,$3,$4,$5)",[c.jobId,c.payer,JSON.stringify(c),signature.toLowerCase(),c.expiresAt]);
 if(saved.rowCount!==1)throw Error("Consent not persisted");
 await client.query("COMMIT");return {status:"consent_saved_local",jobId:c.jobId,paymentAuthorized:false,broadcast:false};
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
// Must be called within the existing locked job transaction.
export async function requireStandardJobConsent({client,provider,jobId,payer,env,candidate,deadline,voucherDigest}){
 local(provider,env);
 let {rows:[r]}=await client.query("SELECT consent,signature,expires_at,budget_id FROM nevo_robinhood.standard_job_consents WHERE job_id=$1 AND payer_agent=$2 FOR UPDATE",[jobId,payer]);
 const {rows:[reservation]}=await client.query("SELECT budget_id FROM nevo_robinhood.standard_budget_reservations WHERE job_id=$1",[jobId]);
 if(reservation||r?.budget_id){
  if(!reservation||r&&r.budget_id!==reservation.budget_id)throw Error("Budget consent binding mismatch");
  const proof=await requireBudgetJobLocal({client,provider,jobId,env,deadline,voucherDigest:candidate?.typed?.digest??voucherDigest});
  const c=proof.consent;
  if(c.payer!==payer||candidate&&(candidate.typed.message.worker!==c.worker||candidate.typed.message.reward!==c.rewardWei||addr(candidate.verifier)!==addr(c.verifier)||addr(candidate.owner)!==addr(c.owner)))throw Error("Budget candidate mismatch");
  if(!r){if(!candidate)throw Error("Budget consent not persisted");await client.query("INSERT INTO nevo_robinhood.standard_job_consents(job_id,payer_agent,consent,signature,expires_at,budget_id) VALUES($1,$2,$3,$4,$5,$6)",[jobId,payer,JSON.stringify(c),proof.signature,c.expiresAt,reservation.budget_id]);}
  else if(r.signature!==proof.signature||standardAgentConsentMessage(r.consent)!==standardAgentConsentMessage(c)||Number(r.expires_at)!==c.expiresAt)throw Error("Stored budget consent mismatch");
  return proof;
 }
 if(!r)throw Error("Standard job consent required");
 const c=r.consent,head=await binding({client,provider,c,env});check(c,r.signature,head.timestamp);
 if(c.jobId!==jobId||c.payer!==payer||Number(r.expires_at)!==c.expiresAt||!Number.isSafeInteger(deadline)||deadline<=head.timestamp||deadline>c.expiresAt|| (candidate&&(candidate.typed.message.payer!==c.payer||candidate.typed.message.worker!==c.worker||candidate.typed.message.reward!==c.rewardWei||addr(candidate.verifier)!==addr(c.verifier)||addr(candidate.owner)!==addr(c.owner)||addr(candidate.typed.domain.verifyingContract)!==addr(c.router))))throw Error("Standard consent voucher mismatch");
 return {consent:c,signature:r.signature};
}
