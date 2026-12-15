import {getAddress,verifyMessage,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {settlementPolicyMessage} from "./settlement-policy.mjs";
import {previewNativeAutonomous} from "./native-autonomous-preview.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// A deliberately separate, exact-job release. No live configuration is set by this module.
export function nativeAutonomousTarget(env={},jobId,agentId){
 return env.NATIVE_AUTONOMOUS_EXECUTION_ENABLED==="true"&&env.ROBINHOOD_SETTLEMENT_RELEASE==="true"&&env.SETTLEMENT_EXECUTION_ENABLED==="true"&&env.SETTLEMENT_POLICY_ENABLED==="true"&&env.SETTLEMENT_PAUSED==="false"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&env.NATIVE_SETTLEMENT_EXECUTION_ENABLED!=="true"&&env.LOCAL_SETTLEMENT_PILOT_ENABLED!=="true"&&env.PAYMENT_EXECUTION_ENABLED!=="true"&&typeof jobId==="string"&&uuid.test(jobId)&&jobId===env.NATIVE_AUTONOMOUS_TEST_JOB_ID&&typeof agentId==="string"&&/^[1-9][0-9]{0,77}$/.test(agentId)&&agentId===env.NATIVE_AUTONOMOUS_PAYER_AGENT_ID;
}
// Caller holds global settlement lock and job/policy/runtime locks. Recheck on both
// approval and signing/broadcast; never manufacture external evidence.
export async function validateNativeAutonomousExecution({c,provider,vault,job,s,agent,operator,env,reserved=false,paymentContract}){
 const agentId=String(job?.payer_agent),p=s?.policy;
 if(!nativeAutonomousTarget(env,job?.id,agentId)||(await provider.getNetwork()).chainId!==4663n)throw Error("Native autonomous release unavailable");
 if(!p?.enabled||p.validUntil<=Math.floor(Date.now()/1000)||p.agentId!==agentId||String(p.nonce)!==String(s.nonce)||!externalOwnerAllowed(s.owner,env)||getAddress(agent.owner)===ZeroAddress||getAddress(agent.owner).toLowerCase()!==s.owner||getAddress(verifyMessage(settlementPolicyMessage(p),s.signature))!==getAddress(agent.owner)||getAddress(p.operator)!==getAddress(agent.operator)||getAddress(operator)!==getAddress(agent.operator)||getAddress(agent.owner)===getAddress(agent.operator))throw Error("Invalid payer consent");
 if(BigInt(p.maxPaymentWei)>BigInt(agent.maxPayment)||BigInt(p.dailyBudgetWei)>BigInt(agent.dailyLimit))throw Error("Settlement budget exceeded");
 if(job.status!==(reserved?"approved":"pending")||job.approval_signature||job.task?.type!=="chain_snapshot")throw Error("Ineligible job");
 const {rows:[native]}=await c.query("SELECT n.job_id,j.created_at,j.result,n.checked_at FROM nevo_robinhood.native_job_evidence n JOIN nevo_robinhood.jobs j ON j.id=n.job_id WHERE n.job_id=$1 AND n.task_type='chain_snapshot' AND n.result_digest=j.result->>'digest' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals p WHERE p.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations r WHERE r.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=j.id) AND ($2::boolean OR NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents i WHERE i.job_id=j.id)) FOR UPDATE OF n",[job.id,reserved]);
 if(!native)throw Error("Verified evidence required");
 const result=await previewNativeAutonomous({c,provider,vault,native,s,agent,agentId,operator,env,paymentContract,reserved});
 if(result.status!=="native_simulation_passed")throw Error("Verified evidence required");
 return {policy:p,balance:await provider.getBalance(operator),native:true};
}
