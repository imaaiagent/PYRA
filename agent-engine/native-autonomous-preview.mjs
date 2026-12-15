import {getAddress,Contract} from "ethers";
import {robinhoodVaultAddress} from "./robinhood-runtime.mjs";
import {previewNativeSettlement} from "./native-settlement-preview.mjs";

// Only called from a read-only transaction after the signed payer policy is checked.
// Native evidence is never converted to an external proposal or used to reserve a payment.
export async function previewNativeAutonomous({c,provider,vault,native,s,agent,agentId,operator,env,paymentContract,reserved=false}){
 const checked=await previewNativeSettlement({pool:c,provider,vault,jobId:native.job_id,sessionOwner:s.owner,env,autonomousReserved:reserved});
 if(!checked.checksPassed)return {status:"native_preflight_blocked",blockers:checked.blockers};
 const p=s.policy,created=new Date(native.created_at).getTime(),reviewed=new Date(native.checked_at).getTime(),authorized=new Date(s.authorized_at).getTime();
 const timestamp=native.result?.result?.timestamp;
 if(!Number.isFinite(created)||!Number.isFinite(reviewed)||!Number.isFinite(authorized)||!Number.isSafeInteger(timestamp)||created<authorized||timestamp<Math.ceil(created/1000)||timestamp>Math.floor(reviewed/1000)||checked.resultDigest!==native.result?.digest||checked.payerAgent!==agentId||getAddress(checked.operator)!==getAddress(operator)||getAddress(checked.owner)!==getAddress(s.owner))throw Error("Native snapshot binding mismatch");
 const {rows:[busy]}=await c.query("SELECT (EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE operator_address=$1 AND state IN ('prepared','submitted')) OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE operator_address=$1 AND status IN ('signed','submitted','uncertain') AND ($2::uuid IS NULL OR job_id<>$2))) AS busy",[getAddress(operator).toLowerCase(),reserved?native.job_id:null]);
 if(busy?.busy!==false)return {status:"native_operator_unresolved"};
 // Count each job once across settlement paths; conservatively include all reserved
 // or approved jobs within the applicable window, even if a prior attempt failed.
 const {rows:[usage]}=await c.query("SELECT COALESCE(sum(j.reward_wei) FILTER (WHERE GREATEST(j.created_at,COALESCE(j.approved_at,j.created_at))>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' OR EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations q WHERE q.job_id=j.id AND q.usage_day=(now() AT TIME ZONE 'UTC')::date) OR EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations q WHERE q.job_id=j.id AND q.usage_day=(now() AT TIME ZONE 'UTC')::date) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts q WHERE q.job_id=j.id AND q.state IN ('prepared','submitted'))),0)::text AS daily,COALESCE(sum(j.reward_wei) FILTER (WHERE j.created_at>=$2 OR j.approved_at>=$2 OR EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations q WHERE q.job_id=j.id AND q.policy_nonce=$3) OR EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations q WHERE q.job_id=j.id AND q.expires_at>now()) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts q WHERE q.job_id=j.id AND q.state IN ('prepared','submitted'))),0)::text AS total FROM nevo_robinhood.jobs j WHERE j.payer_agent=$1 AND j.id<>$4 AND (j.status IN ('approved','completed') OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents q WHERE q.job_id=j.id) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts q WHERE q.job_id=j.id) OR EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations q WHERE q.job_id=j.id) OR EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations q WHERE q.job_id=j.id))",[agentId,s.authorized_at,s.nonce,native.job_id]);
 const reward=BigInt(checked.rewardWei);
 const head=await provider.getBlock("latest");
 if(!Number.isSafeInteger(head?.timestamp)||!Number.isSafeInteger(head?.number)||head.number-native.result.result.blockNumber+1<12)throw Error("Insufficient confirmations");
 const spent=BigInt(agent.day)===BigInt(Math.floor(head.timestamp/86400))?BigInt(agent.spent):0n;
 const daily=BigInt(usage.daily)>spent?BigInt(usage.daily):spent;
 if(reward<=0n||reward>BigInt(p.maxPaymentWei)||reward>BigInt(agent.maxPayment)||reward>BigInt(agent.balance)||daily+reward>BigInt(p.dailyBudgetWei)||BigInt(usage.total)+reward>BigInt(p.totalBudgetWei)||spent+reward>BigInt(agent.dailyLimit))throw Error("Settlement budget exceeded");
 const pay=paymentContract??new Contract(robinhoodVaultAddress(),["function pay(uint256,uint256,uint256)"],provider);
 const gas=await pay.pay.estimateGas(agentId,checked.workerAgent,checked.rewardWei,{from:operator}),fees=await provider.getFeeData(),price=fees.maxFeePerGas??fees.gasPrice;
 if(typeof gas!=="bigint"||gas<=0n||typeof price!=="bigint"||price<=0n)throw Error("Gas unavailable");
 const cost=gas*price;
 if(cost>BigInt(p.maxGasWei))throw Error("Settlement budget exceeded");
 if(await provider.getBalance(operator)<cost)throw Error("Operator gas insufficient");
 if(p.validUntil<=Math.floor(Date.now()/1000))throw Error("Settlement disabled or expired");
 await pay.pay.staticCall(agentId,checked.workerAgent,checked.rewardWei,{from:operator});
 return {status:"native_simulation_passed",confirmations:checked.confirmations};
}
