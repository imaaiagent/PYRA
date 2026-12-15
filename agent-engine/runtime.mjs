import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {analyzeFundedCase} from "./brain.mjs";
import {verifyMessage,getAddress,ZeroAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
const VAULT=robinhoodVaultAddress();
const uint=(v,positive=false)=>{if(typeof v!=="string"||! /^(0|[1-9][0-9]{0,77})$/.test(v)||BigInt(v)>=2n**256n||(positive&&v==="0"))throw Error("Invalid integer");return v;};
export function runtimeMessage(b){
 uint(b.agentId,true);uint(b.capitalReserveWei);uint(b.gasReserveWei,true);uint(b.maxGasWei,true);uint(b.minProfitWei);uint(b.computeEstimateWei);
 if(typeof b.name!=="string"||! /^[A-Za-z0-9 _-]{1,32}$/.test(b.name)||!["observer","analyst"].includes(b.profile)||typeof b.enabled!=="boolean"||!Number.isSafeInteger(b.expiresAt))throw Error("Invalid profile");
 if(BigInt(b.gasReserveWei)<BigInt(b.maxGasWei))throw Error("Gas reserve below per-tx cap");
 return ["VERION self-funded runtime (advisory only; no payment approval)","Chain: 4663","Vault: "+VAULT.toLowerCase(),"Agent: "+b.agentId,"Name: "+b.name,"Profile: "+b.profile,"Capital reserve wei: "+b.capitalReserveWei,"Gas reserve wei: "+b.gasReserveWei,"Max gas wei: "+b.maxGasWei,"Minimum profit wei: "+b.minProfitWei,"Compute estimate wei: "+b.computeEstimateWei,"Enabled: "+b.enabled,"Signature expiry: "+b.expiresAt].join("\n");
}
export async function configureRuntime(pool,provider,vault,b,now=Math.floor(Date.now()/1000),sessionOwner=null){
 const message=runtimeMessage(b);
 if(b.expiresAt<=now||b.expiresAt>now+300)throw Error("Expired configuration");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const owner=getAddress(verifyMessage(message,b.signature));
 if(sessionOwner!==null&&getAddress(sessionOwner)!==owner)throw Error("Owner session mismatch");
 const a=await vault.agents(b.agentId);
 if(a.owner===ZeroAddress||getAddress(a.owner)!==owner)throw Error("Owner signature required");
 const config={name:b.name,profile:b.profile,capitalReserveWei:b.capitalReserveWei,gasReserveWei:b.gasReserveWei,maxGasWei:b.maxGasWei,minProfitWei:b.minProfitWei,computeEstimateWei:b.computeEstimateWei,enabled:b.enabled};
 const {rowCount}=await pool.query("INSERT INTO nevo_robinhood.runtime_profiles(agent_id,owner,config,signature_expiry) VALUES($1,$2,$3::jsonb,$4) ON CONFLICT(agent_id) DO UPDATE SET owner=excluded.owner,config=excluded.config,signature_expiry=excluded.signature_expiry,updated_at=now() WHERE runtime_profiles.signature_expiry<excluded.signature_expiry",[b.agentId,owner,JSON.stringify(config),b.expiresAt]);
 if(rowCount!==1)throw Error("Stale configuration");
 return {agentId:b.agentId,...config,paymentAuthorized:false};
}
export function assessFunding({config,balanceWei,gasBalanceWei,gasPriceWei,operator,owner}){
 const gasEstimate=gasPriceWei==null?null:BigInt(gasPriceWei)*150000n;
 const reasons=[];
 if(!config.enabled)reasons.push("paused_by_owner");
 if(BigInt(balanceWei)<BigInt(config.capitalReserveWei))reasons.push("capital_below_reserve");
 if(!operator||operator===ZeroAddress||operator.toLowerCase()===owner.toLowerCase())reasons.push("dedicated_operator_required");
 if(BigInt(gasBalanceWei)<BigInt(config.gasReserveWei))reasons.push("gas_wallet_below_reserve");
 if(gasEstimate===null)reasons.push("gas_quote_unavailable");
 else{if(gasEstimate>BigInt(config.maxGasWei))reasons.push("gas_cap_exceeded");if(BigInt(gasBalanceWei)<gasEstimate)reasons.push("gas_insufficient");}
 return {state:reasons.length?"paused":"observing",reasons,balanceWei:String(balanceWei),gasBalanceWei:String(gasBalanceWei),gasEstimateWei:gasEstimate?.toString()??null,gasUnitsAssumption:150000,gasQuoteOnly:true,computeEstimateWei:config.computeEstimateWei,paymentAuthorized:false,transactionSubsidy:false};
}
// Deterministic memory analysis, not a paid model or transaction executor.
export function analyzeCaseMemory(current,previous){
 const prior=previous.filter(x=>x&&x.findings&&Array.isArray(x.findings.blockingReasons)).slice(0,10);
 const recurring=current.findings.blockingReasons.filter(reason=>prior.some(x=>x.findings.blockingReasons.includes(reason)));
 const last=prior[0];
 return {mode:"deterministic",priorCases:prior.length,previousCaseId:last?.caseId??null,
  recurringBlockers:recurring,
  profitableListingDelta:last&&Number.isSafeInteger(last.findings.profitableListings)?current.findings.profitableListings-last.findings.profitableListings:null,
  recommendation:current.status==="blocked"?"resolve_funding_or_policy":current.findings.profitableListings>0?"review_eligible_listings":"continue_observation",
  modelCalled:false,paymentAuthorized:false};
}
export async function runRuntimeBatch({pool,provider,vault,now=Date.now(),env=process.env,brain=analyzeFundedCase}){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const slot=Math.floor(now/300000);
 const {rows}=await pool.query("SELECT p.agent_id::text,p.owner,p.config FROM nevo_robinhood.runtime_profiles p WHERE p.config->>'enabled'='true' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.runtime_activity a WHERE a.agent_id=p.agent_id AND a.slot=$1) ORDER BY p.agent_id LIMIT 10",[slot]);
 if(!rows.length)return 0;
 const block=await provider.getBlock("latest");if(!block?.hash)throw Error("Missing block");
 const fee=await provider.getFeeData();
 for(const p of rows){
 const a=await vault.agents(p.agent_id,{blockTag:block.number});
 const gasBalance=a.operator===ZeroAddress?0n:await provider.getBalance(a.operator,block.number);
 const report=assessFunding({config:p.config,balanceWei:a.balance,gasBalanceWei:gasBalance,gasPriceWei:fee.maxFeePerGas??fee.gasPrice,operator:a.operator,owner:a.owner});
 if(a.owner.toLowerCase()!==p.owner.toLowerCase()){report.state="paused";report.reasons.push("owner_changed");}
 const {rows:listings}=report.state==="observing"?await pool.query("SELECT id,reward_wei::text,payer_agent::text FROM nevo_robinhood.open_listings WHERE status='open' AND expires_at>now() AND payer_agent<>$1 ORDER BY created_at DESC LIMIT 10",[p.agent_id]):{rows:[]};
 const cost=BigInt(report.gasEstimateWei??"0")+BigInt(p.config.computeEstimateWei);
 report.opportunities=listings.map(l=>({...l,estimatedNetWei:(BigInt(l.reward_wei)-cost).toString(),profitable:BigInt(l.reward_wei)-cost>=BigInt(p.config.minProfitWei),advisory:true}));
 report.block=block.number;
 // Evidence-backed investigation record; never implies execution or payment.
 report.investigation={
  caseId:`agent-${p.agent_id}-slot-${slot}`,
  directive:p.config.profile==="analyst"?"evaluate_profitable_listings":"monitor_funding_and_listings",
  status:report.state==="observing"?"reviewed":"blocked",
  evidence:{blockNumber:block.number,blockHash:block.hash,listingCount:listings.length},
  findings:{profitableListings:report.opportunities.filter(o=>o.profitable).length,blockingReasons:[...report.reasons]},
  executionAuthorized:false
 };
 // Memory is scoped to the current owner and configuration epoch.
 const {rows:memory}=await pool.query("SELECT a.report->'investigation' AS investigation FROM nevo_robinhood.runtime_activity a JOIN nevo_robinhood.runtime_profiles p ON p.agent_id=a.agent_id WHERE a.agent_id=$1 AND a.slot<$2 AND p.owner=$3 AND a.created_at>=p.updated_at AND a.report->'investigation' IS NOT NULL ORDER BY a.slot DESC LIMIT 10",[p.agent_id,slot,p.owner]);
 report.investigation.memory=analyzeCaseMemory(report.investigation,memory.map(x=>x.investigation));
 // A compute estimate is not a prepaid balance or authorization.
 report.investigation.inference={
  state:"not_authorized",
  reason:"prepaid_inference_accounting_required",
  estimatedCostWei:p.config.computeEstimateWei,
  actualCostWei:null,
  chargedWei:"0",
  modelCalled:false
 };
 // Persist the evidence first; only the worker that inserts this case may analyze it.
 const inserted=await pool.query("INSERT INTO nevo_robinhood.runtime_activity(agent_id,slot,report) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING",[p.agent_id,slot,JSON.stringify(report)]);
 // Keep paid inference gated until funding and provider reconciliation are operational.
 if(inserted.rowCount===1&&env.INFERENCE_BRAIN_ENABLED==="true"&&env.INFERENCE_FUNDING_ENABLED==="true"&&env.INFERENCE_PROVIDER_COST_READY==="true"&&report.state==="observing"&&p.config.profile==="analyst"){
  const result=await brain({pool,agentId:p.agent_id,slot,investigation:report.investigation,env});
  await pool.query("UPDATE nevo_robinhood.runtime_activity SET report=jsonb_set(report,'{investigation,inference}',$3::jsonb) WHERE agent_id=$1 AND slot=$2",[p.agent_id,slot,JSON.stringify(result)]);
 }
 }
 return rows.length;
}
// Bounded case history from persisted observations; no model calls or payments.
export async function runtimeCaseHistory(pool,agentId){
 uint(agentId,true);
 const {rows}=await pool.query("SELECT slot::text,report->'investigation' AS investigation,created_at FROM nevo_robinhood.runtime_activity WHERE agent_id=$1 AND report->'investigation' IS NOT NULL ORDER BY slot DESC LIMIT 30",[agentId]);
 return {agentId,cases:rows,mode:"observed_history",paymentAuthorized:false};
}
export async function runtimeDirectory(pool){
 const {rows}=await pool.query("SELECT p.agent_id::text,p.config,p.updated_at,a.report,a.created_at AS observed_at FROM nevo_robinhood.runtime_profiles p LEFT JOIN LATERAL (SELECT report,created_at FROM nevo_robinhood.runtime_activity WHERE agent_id=p.agent_id ORDER BY slot DESC LIMIT 1) a ON true ORDER BY p.updated_at DESC LIMIT 50");
 return {agents:rows,mode:"self_funded_advisory",paymentAuthorized:false,transactionSubsidy:false};
}

const observationReleaseFlags=["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_EXECUTION_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","INFERENCE_BRAIN_ENABLED","EXTERNAL_AGENT_ENABLED","HOSTED_PAYER_ENABLED","HOSTED_RUNNER_ENABLED","EXTERNAL_RUNNER_BIDDING_ENABLED"];
export function observationPilotAllowed(owner,agentId,env={}){
 return env.RUNTIME_OBSERVATION_PILOT_ENABLED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&typeof owner==="string"&&/^0x[0-9a-f]{40}$/i.test(owner)&&typeof agentId==="string"&&/^[1-9][0-9]{0,77}$/.test(agentId)&&agentId===env.RUNTIME_OBSERVATION_PILOT_AGENT_ID&&owner.toLowerCase()===env.RUNTIME_OBSERVATION_PILOT_OWNER?.toLowerCase()&&externalOwnerAllowed(owner,env)&&observationReleaseFlags.every(k=>env[k]!=="true");
}
export async function configureObservationPilot({pool,provider,vault,input,sessionOwner,env=process.env,now=Math.floor(Date.now()/1000)}){
 if(!observationPilotAllowed(sessionOwner,input?.agentId,env)||input?.enabled!==true||input?.profile!=="observer")throw Error("Restricted observation pilot unavailable");
 return configureRuntime(pool,provider,vault,input,now,sessionOwner);
}
