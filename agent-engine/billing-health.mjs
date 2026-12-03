import {compareProviderBilling} from "./provider-billing.mjs";
// A lagged billing snapshot is a health gate, NOT a real-time spending cap.
// This module never enables funding, calls a model, or moves money.
export async function checkBillingHealth({pool,env=process.env,now=Math.floor(Date.now()/1000)}){
 const deny=reason=>({allowed:false,reason});
 if(env.INFERENCE_BILLING_HEALTH_ENABLED!=="true")return deny("billing_health_disabled");
 const project=env.OPENAI_BILLING_PROJECT_ID;
 if(!/^proj_[A-Za-z0-9_-]{1,128}$/.test(project||"")||!Number.isSafeInteger(now)||now<172800)return deny("invalid_configuration");
 const end=Math.floor(now/86400)*86400-86400,start=end-86400;
 let budget;
 try{budget=compareProviderBilling({start,end,providerTotalUsd:"0",allocatedBudgetUsd:env.INFERENCE_PROVIDER_DAILY_BUDGET_USD}).allocatedBudgetNanoUsd;}
 catch{return deny("invalid_configuration");}
 if(BigInt(budget)===0n)return deny("zero_budget");
 try{
 const {rows:[row]}=await pool.query("SELECT provider_nano_usd::text,budget_nano_usd::text,state,extract(epoch from observed_at)::bigint::text AS observed_epoch FROM nevo_engine.provider_billing_snapshots WHERE project_id=$1 AND window_start=$2 AND window_end=$3",[project,start,end]);
 if(!row)return deny("missing_snapshot");
 const observed=Number(row.observed_epoch);
 if(!Number.isSafeInteger(observed)||observed>now||observed<now-7200)return deny("stale_snapshot");
 if(row.budget_nano_usd!==budget)return deny("budget_changed");
 if(row.state!=="within_budget")return deny("billing_review_required");
 if(typeof row.provider_nano_usd!=="string"||!/^(0|[1-9][0-9]{0,29})$/.test(row.provider_nano_usd)||BigInt(row.provider_nano_usd)>=BigInt(budget))return deny("budget_exhausted");
 return {allowed:true,reason:"billing_snapshot_healthy",realTimeCapVerified:false};
 }catch{return deny("billing_unavailable");}
}
