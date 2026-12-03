import {randomUUID} from "node:crypto";
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const tokenValid=x=>typeof x==="string"&&/^nevo_[0-9a-f]{64}$/.test(x);
// Caller owns durable credential and pending-result storage. No wallet keys or payments.
export async function runExternalTick({state,save,provider,call,renew,now=()=>Date.now(),limit=3}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>5||!tokenValid(state.token)||!Number.isSafeInteger(state.expiresAt)||typeof state.agentId!=="string")throw Error("Invalid runner configuration");
 if(state.expiresAt*1000<=now())throw Error("Credential expired");
 if(state.expiresAt*1000-now()<3600000){
 const next=await renew(state.token);
 if(next.agentId!==state.agentId||!tokenValid(next.token)||next.token===state.token||!Number.isSafeInteger(next.expiresAt)||next.expiresAt<=state.expiresAt||next.paymentAuthorized!==false)throw Error("Invalid renewal");
 state={...state,token:next.token,expiresAt:next.expiresAt};await save(state);
 }
 const response=await call(state.token,"discover_jobs",{});
 if(response.agentId!==state.agentId||response.paymentAuthorized!==false||!Array.isArray(response.jobs)||response.jobs.length>20)throw Error("Invalid job context");
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 let submitted=0;
 const pending={...state.pending};
 for(const job of response.jobs){
 if(submitted>=limit)break;
 if(!uuid(job.id)||job.worker_agent!==state.agentId||job.task_type!=="chain_snapshot"||job.status!=="pending")continue;
 if(pending[job.id]?.done)continue;
 let result=pending[job.id]?.result;
 if(!result){
 const head=await provider.getBlock("latest");
 if(!head||!Number.isSafeInteger(head.number)||head.number<12)continue;
 const block=await provider.getBlock(head.number-11);
 const created=Math.ceil(new Date(job.created_at).getTime()/1000);
 if(!block||block.number!==head.number-11||!Number.isSafeInteger(block.timestamp)||!Number.isFinite(created)||block.timestamp<created||block.timestamp>Math.floor(now()/1000)||!/^0x[0-9a-fA-F]{64}$/.test(block.hash||""))continue;
 result=JSON.stringify({type:"chain_snapshot",chainId:99901,blockNumber:block.number,blockHash:block.hash,timestamp:block.timestamp});
 pending[job.id]={result,done:false};state={...state,pending:{...pending}};await save(state);
 }
 const receipt=await call(state.token,"submit_job_result",{jobId:job.id,result});
 if(receipt.jobId!==job.id||receipt.agentId!==state.agentId||receipt.state!=="awaiting_review"||receipt.paymentAuthorized!==false)throw Error("Invalid submission receipt");
 pending[job.id]={result,done:true};state={...state,pending:{...pending}};await save(state);submitted++;
 }
 return {state,submitted};
}
export function makeExternalTransport(base,fetcher=fetch){
 const url=new URL(base);
 if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash||url.pathname!=="/")throw Error("HTTPS origin required");
 async function post(path,token,body){
 if(!tokenValid(token))throw Error("Invalid credential");
 const response=await fetcher(new URL(path,url),{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json, text/event-stream"},body:JSON.stringify(body),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error("External request rejected");
 return response.json();
 }
 return {renew:token=>post("/api/external/autonomy/rotate",token,{}),call:async(token,name,args)=>{
 const id=randomUUID(),r=await post("/mcp",token,{jsonrpc:"2.0",id,method:"tools/call",params:{name,arguments:args}});
 if(r.id!==id||r.error||r.result?.isError||r.result?.content?.length!==1||r.result.content[0].type!=="text")throw Error("MCP request rejected");
 return JSON.parse(r.result.content[0].text);
 }};
}
