import {fetchProviderBilling} from "./provider-billing-openai.mjs";
// An explicit, isolated operator job. Do not put organization admin keys in the public API.
export async function refreshBillingSnapshot({pool,env=process.env,now=Math.floor(Date.now()/1000),fetcher=fetch}){
 if(env.INFERENCE_BILLING_READ_ENABLED!=="true")return {state:"disabled"};
 const end=Math.floor(now/86400)*86400-86400,start=end-86400;
 const report=await fetchProviderBilling({start,end,allocatedBudgetUsd:env.INFERENCE_PROVIDER_DAILY_BUDGET_USD,env,now,fetcher});
 await pool.query("INSERT INTO nevo_engine.provider_billing_snapshots(project_id,window_start,window_end,provider_nano_usd,budget_nano_usd,state) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(project_id,window_start,window_end) DO UPDATE SET provider_nano_usd=EXCLUDED.provider_nano_usd,budget_nano_usd=EXCLUDED.budget_nano_usd,state=EXCLUDED.state,observed_at=now()",[env.OPENAI_BILLING_PROJECT_ID,start,end,report.providerTotalNanoUsd,report.allocatedBudgetNanoUsd,report.state]);
 return report;
}
