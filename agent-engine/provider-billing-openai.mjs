import {compareProviderBilling} from "./provider-billing.mjs";
// Internal read-only adapter. Keep the organization admin credential outside public services.
export async function fetchProviderBilling({start,end,allocatedBudgetUsd,env=process.env,fetcher=fetch,now=Math.floor(Date.now()/1000)}){
 const project=env.OPENAI_BILLING_PROJECT_ID,key=env.OPENAI_BILLING_ADMIN_KEY;
 if(env.INFERENCE_BILLING_READ_ENABLED!=="true"||!key||!/^proj_[A-Za-z0-9_-]{1,128}$/.test(project||""))throw Error("Billing read disabled");
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start%86400||end%86400||end>now-86400)throw Error("Use closed UTC billing days");
 compareProviderBilling({start,end,allocatedBudgetUsd,providerTotalUsd:"0"});
 let total=0n,page=null;const seen=new Set(),days=new Set();
 for(let i=0;i<32;i++){
  const url=new URL("https://api.openai.com/v1/organization/costs");
  for(const [k,v] of Object.entries({start_time:start,end_time:end,bucket_width:"1d",limit:31}))url.searchParams.set(k,String(v));
  url.searchParams.append("project_ids",project);url.searchParams.append("group_by","project_id");
  if(page)url.searchParams.set("page",page);
  const response=await fetcher(url.toString(),{method:"GET",headers:{Authorization:"Bearer "+key},redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error("Provider billing unavailable");
  const data=await response.json();
  if(!Array.isArray(data.data)||typeof data.has_more!=="boolean")throw Error("Invalid billing response");
  for(const bucket of data.data){
   const t=bucket.start_time;
   if(!Number.isSafeInteger(t)||t<start||t>=end||t%86400||bucket.end_time!==t+86400||days.has(t)||!Array.isArray(bucket.results))throw Error("Invalid billing bucket");
   days.add(t);
   for(const row of bucket.results){
    if(row.project_id!==project||row.amount?.currency!=="usd"||typeof row.amount.value!=="number"||!Number.isFinite(row.amount.value)||row.amount.value<0||row.amount.value>1000000)throw Error("Invalid project billing amount");
    // Round each provider numeric amount upward to nano-USD; conservative, not invoice precision.
    total+=BigInt(Math.ceil(row.amount.value*1e9));
   }
  }
  if(!data.has_more){
   const usd=(total/1000000000n).toString()+"."+(total%1000000000n).toString().padStart(9,"0");
   return {...compareProviderBilling({start,end,providerTotalUsd:usd,allocatedBudgetUsd,complete:days.size===(end-start)/86400}),source:"openai_project_costs",rounding:"upward_nano_usd",invoiceFinal:false};
  }
  page=data.next_page;
  if(typeof page!=="string"||!page||page.length>2048||seen.has(page))throw Error("Invalid billing cursor");
  seen.add(page);
 }
 throw Error("Billing pagination limit exceeded");
}
