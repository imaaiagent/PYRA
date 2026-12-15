import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {assertExternalResultBinding} from "./settlement-evidence.mjs";
import {validateNativeAutonomousExecution} from "./native-autonomous-execution.mjs";
import {getAddress,verifyMessage,Contract,ZeroAddress} from "ethers";
import {settlementPolicyMessage,validateSettlementCandidate} from "./settlement-policy.mjs";
import {verifyExternalSnapshot} from "./external-job-verification.mjs";
import {externalOwnerAllowed} from "./external-agents.mjs";
// One fail-closed gate shared by approval, signing and delegated broadcast. Existing receipts remain observable when disabled.
export const settlementExecutionEnabled=(e={})=>e.ROBINHOOD_SETTLEMENT_RELEASE==="true"&&e.SETTLEMENT_EXECUTION_ENABLED==="true"&&e.SETTLEMENT_POLICY_ENABLED==="true"&&e.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&e.SETTLEMENT_PAUSED==="false"&&e.NATIVE_SETTLEMENT_EXECUTION_ENABLED!=="true"&&e.LOCAL_SETTLEMENT_PILOT_ENABLED!=="true";
export function signedGasCost(tx){
 const price=tx.maxFeePerGas??tx.gasPrice;
 if(typeof price!=="bigint"||price<=0n||typeof tx.gasLimit!=="bigint"||tx.gasLimit<=0n)throw Error("Invalid signed gas cost");
 return tx.gasLimit*price;
}
export function checkSignedGas(tx,policy,balance){
 const cost=signedGasCost(tx);
 if(cost>BigInt(policy.maxGasWei)||cost>balance)throw Error("Signed gas exceeds authorized maximum or operator balance");
 return cost;
}
// Caller holds job lock in the same transaction as signing or broadcast.
// The policy row lock serializes revocation and new authorizations against this check.
export async function revalidateSettlement({client,provider,job,operator,env=process.env,vault}){
 if(!settlementExecutionEnabled(env)||(await provider.getNetwork()).chainId!==4663n)throw Error("Settlement execution unavailable");
 if(!job||job.status!=="approved"||job.approval_signature||!job.approved_at)throw Error("Delegated approval required");
 const {rows:[s]}=await client.query("SELECT s.*,q.reward_wei::text AS reserved_reward,q.policy_nonce::text AS reserved_nonce,q.usage_day=(now() AT TIME ZONE 'UTC')::date AS today FROM nevo_robinhood.settlement_policies s JOIN nevo_robinhood.settlement_reservations q ON q.payer_agent=s.agent_id JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=s.agent_id WHERE q.job_id=$1 AND s.agent_id=$2 AND lower(r.owner)=s.owner AND r.config->>'enabled'='true' FOR UPDATE OF s,q,r",[job.id,job.payer_agent]);
 if(!s||!s.today||String(s.nonce)!==s.reserved_nonce||String(job.reward_wei)!==s.reserved_reward||!externalOwnerAllowed(s.owner,env))throw Error("Current reservation required");
 const p=s.policy;
 if(!p.enabled||p.validUntil<=Math.floor(Date.now()/1000)||String(p.nonce)!==String(s.nonce)||String(p.agentId)!==String(job.payer_agent))throw Error("Consent expired or changed");
 const contract=vault??new Contract(robinhoodVaultAddress(),["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)","function pay(uint256,uint256,uint256)"],provider);
 const a=await contract.agents(job.payer_agent);
 if(a.owner===ZeroAddress||a.operator===ZeroAddress||getAddress(a.owner).toLowerCase()!==s.owner||getAddress(verifyMessage(settlementPolicyMessage(p),s.signature))!==getAddress(a.owner)||getAddress(p.operator)!==getAddress(a.operator)||getAddress(operator)!==getAddress(a.operator)||getAddress(a.owner)===getAddress(a.operator))throw Error("Operator or owner mismatch");
 const {rows:[market]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.open_listings l JOIN nevo_robinhood.market_bids b ON b.listing_id=l.id AND b.worker_agent=$2 AND b.ask_wei=$3 WHERE l.matched_job=$1 AND l.status='matched' AND l.payer_agent=$4 AND l.reward_wei>=$3) AS matched",[job.id,job.worker_agent,job.reward_wei,job.payer_agent]);
 const {rows:[proposal]}=await client.query("SELECT * FROM nevo_robinhood.external_job_proposals WHERE job_id=$1 FOR UPDATE",[job.id]);
 if(env.NATIVE_AUTONOMOUS_EXECUTION_ENABLED==="true"){
  if(proposal||market?.matched!==true)throw Error("Ineligible job");
  return validateNativeAutonomousExecution({c:client,provider,vault:contract,job,s,agent:a,operator,env,reserved:true,paymentContract:contract});
 }
 const pendingJob={...job,status:"pending",marketplaceMatched:market?.matched===true};
 assertExternalResultBinding(job,proposal);
 const evidence=await verifyExternalSnapshot({provider,proposal,job:pendingJob});
 const {rows:[usage]}=await client.query("SELECT COALESCE(sum(reward_wei) FILTER (WHERE usage_day=(now() AT TIME ZONE 'UTC')::date),0)::text AS \"dailyWei\",COALESCE(sum(reward_wei) FILTER (WHERE policy_nonce=$2),0)::text AS \"totalWei\" FROM nevo_robinhood.settlement_reservations WHERE payer_agent=$1 AND job_id<>$3",[job.payer_agent,s.nonce,job.id]);
 const gas=await contract.pay.estimateGas(job.payer_agent,job.worker_agent,job.reward_wei,{from:operator});
 const fees=await provider.getFeeData(),price=fees.maxFeePerGas??fees.gasPrice;
 if(typeof price!=="bigint"||price<=0n)throw Error("Gas unavailable");
 const balance=await provider.getBalance(operator),cost=gas*price;
 if(balance<cost)throw Error("Insufficient operator gas");
 validateSettlementCandidate({policy:p,signature:s.signature,agent:a,job:pendingJob,evidence,proposal,usage,gasWei:String(cost),now:Math.floor(Date.now()/1000),authorizedAt:new Date(s.authorized_at).getTime()});
 await contract.pay.staticCall(job.payer_agent,job.worker_agent,job.reward_wei,{from:operator});
 return {policy:p,balance};
}
