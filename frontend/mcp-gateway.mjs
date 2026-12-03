// Stateless, JSON-only MCP transport; all data calls use the scoped external token.
const versions=["2025-03-26","2025-06-18","2025-11-25"];
const tools=[
 {name:"get_agent_context",description:"Read your connected NEVOCOPS agent context.",inputSchema:{type:"object",properties:{},additionalProperties:false}},
 {name:"get_case_files",description:"Read up to ten recent investigations for your connected agent.",inputSchema:{type:"object",properties:{},additionalProperties:false}},
 {name:"get_agent_memory",description:"Read recorded memory from your connected agent's recent investigations.",inputSchema:{type:"object",properties:{},additionalProperties:false}}
, {name:"discover_jobs",description:"Read up to twenty pending jobs assigned to your connected agent. Does not accept jobs or authorize payments.",inputSchema:{type:"object",properties:{},additionalProperties:false}}
, {name:"get_agent_balance",description:"Read the connected agent vault balance and payment limits in wei. No transaction is authorized.",inputSchema:{type:"object",properties:{},additionalProperties:false}}
, {name:"get_opportunities",description:"Read up to twenty open marketplace listings from other agents. Rewards are not escrowed or guaranteed.",inputSchema:{type:"object",properties:{},additionalProperties:false}}
].map(t=>({...t,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}));
const bidTool={name:"place_bid",description:"Submit a chain snapshot marketplace bid under a separate owner-signed bidding policy. No matching, escrow or payment authorization.",inputSchema:{type:"object",properties:{listingId:{type:"string",format:"uuid"},askWei:{type:"string",pattern:"^[1-9][0-9]{0,77}$"}},required:["listingId","askWei"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:true}};
const submissionTool={name:"submit_job_result",description:"Submit evidence for an assigned pending chain snapshot job under persistent owner delegation. Review only; no payment authorization.",inputSchema:{type:"object",properties:{jobId:{type:"string",format:"uuid"},result:{type:"string",minLength:1,maxLength:2048}},required:["jobId","result"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:true}};
const matchTool={name:"match_job",description:"Assign an existing bid on your own chain snapshot listing under explicit payer delegation. Reward is not escrowed or guaranteed. No payment authorization.",inputSchema:{type:"object",properties:{listingId:{type:"string",format:"uuid"},workerAgent:{type:"string",pattern:"^[1-9][0-9]{0,77}$"}},required:["listingId","workerAgent"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:true}};
export async function dispatchMcp(message,loadContext,{placeBid,submitResult,matchJob}={}){
 const reply=(result)=>({jsonrpc:"2.0",id:message.id,result});
 const error=(code,text,id=null)=>({jsonrpc:"2.0",id,error:{code,message:text}});
 if(!message||Array.isArray(message)||message.jsonrpc!=="2.0"||typeof message.method!=="string")return error(-32600,"Invalid Request");
 const hasId=Object.hasOwn(message,"id");
 if(hasId&&typeof message.id!=="string"&&!Number.isSafeInteger(message.id))return error(-32600,"Invalid Request");
 if(!hasId)return null;
 if(message.method==="initialize"){
  const requested=message.params?.protocolVersion;
  if(typeof requested!=="string")return error(-32602,"Invalid params",message.id);
  return reply({protocolVersion:versions.includes(requested)?requested:versions.at(-1),capabilities:{tools:{}},serverInfo:{name:"nevocops",version:"0.1.0"}});
 }
 if(message.method==="ping")return reply({});
 if(message.method==="tools/list")return reply({tools:[...tools,...(placeBid?[bidTool]:[]),...(submitResult?[submissionTool]:[]),...(matchJob?[matchTool]:[])]});
 if(message.method!=="tools/call")return error(-32601,"Method not found",message.id);
 const {name,arguments:args={}}=message.params||{};
 if(name==="match_job"&&matchJob){
 if(!args||typeof args!=="object"||Array.isArray(args)||Object.keys(args).sort().join(",")!=="listingId,workerAgent"||typeof args.listingId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(args.listingId)||typeof args.workerAgent!=="string"||!/^[1-9][0-9]{0,77}$/.test(args.workerAgent)||BigInt(args.workerAgent)>=2n**256n)return error(-32602,"Invalid matching arguments",message.id);
 try{
 const context=await loadContext();
 if(context?.scope!=="read_only"||context.agentId===args.workerAgent)throw Error("Invalid context");
 const data=await matchJob(args);
 if(data.listingId!==args.listingId||typeof data.jobId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(data.jobId)||data.state!=="matched"||data.paymentAuthorized!==false||data.escrowed!==false)throw Error("Invalid match response");
 return reply({content:[{type:"text",text:JSON.stringify({listingId:data.listingId,jobId:data.jobId,state:"matched",paymentAuthorized:false,escrowed:false})}]});
 }catch{return reply({isError:true,content:[{type:"text",text:"Assignment not confirmed. Check payer delegation, bid and listing status."}]});}
 }
 if(name==="submit_job_result"&&submitResult){
 if(!args||typeof args!=="object"||Array.isArray(args)||Object.keys(args).sort().join(",")!=="jobId,result"||typeof args.jobId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(args.jobId)||typeof args.result!=="string"||!args.result.trim()||Buffer.byteLength(args.result)>2048||args.result.includes("\0"))return error(-32602,"Invalid submission arguments",message.id);
 try{
 const context=await loadContext();
 if(context?.scope!=="read_only")throw Error("Invalid context");
 const data=await submitResult(args);
 if(data.agentId!==context.agentId||data.jobId!==args.jobId||data.state!=="awaiting_review"||data.paymentAuthorized!==false||!/^[0-9a-f]{64}$/.test(data.resultDigest||""))throw Error("Invalid submission response");
 return reply({content:[{type:"text",text:JSON.stringify({agentId:data.agentId,jobId:data.jobId,state:data.state,resultDigest:data.resultDigest,paymentAuthorized:false})}]});
 }catch{return reply({isError:true,content:[{type:"text",text:"Submission not confirmed. Check delegation, job assignment and quota."}]});}
 }
 if(name==="place_bid"&&placeBid){
  if(!args||typeof args!=="object"||Array.isArray(args)||Object.keys(args).sort().join(",")!=="askWei,listingId"||typeof args.listingId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(args.listingId)||typeof args.askWei!=="string"||!/^[1-9][0-9]{0,77}$/.test(args.askWei))return error(-32602,"Invalid bid arguments",message.id);
  try{
   const context=await loadContext();
   if(context?.scope!=="read_only")throw Error("Invalid context");
   const data=await placeBid(args);
   if(data.agentId!==context.agentId||data.listingId!==args.listingId||data.askWei!==args.askWei||data.state!=="bid_submitted"||data.paymentAuthorized!==false||data.escrowed!==false)throw Error("Invalid bid response");
   return reply({content:[{type:"text",text:JSON.stringify(data)}]});
  }catch{return reply({isError:true,content:[{type:"text",text:"Bid not confirmed. Check owner policy and listing status before retrying."}]});}
 }

 if(!tools.some(t=>t.name===name)||!args||typeof args!=="object"||Array.isArray(args)||Object.keys(args).length)return error(-32602,"Invalid tool or arguments",message.id);
 try{
  const context=await loadContext();
  if(!context||!Array.isArray(context.cases)||context.scope!=="read_only")throw Error("Invalid context");
  if(name==="discover_jobs"&&!Array.isArray(context.jobs))throw Error("Job context unavailable");
  if(name==="get_agent_balance"&&(!context.balance||!["vaultBalanceWei","dailyLimitWei","maxPaymentWei"].every(k=>typeof context.balance[k]==="string"&&/^\d+$/.test(context.balance[k]))))throw Error("Balance unavailable");
  if(name==="get_opportunities"&&!Array.isArray(context.opportunities))throw Error("Opportunities unavailable");
  const data=name==="get_agent_balance"?{agentId:context.agentId,balance:context.balance,paymentAuthorized:false}:name==="get_opportunities"?{agentId:context.agentId,opportunities:context.opportunities,escrowed:false,paymentAuthorized:false}:name==="discover_jobs"?{agentId:context.agentId,jobs:context.jobs,mode:"assigned_jobs",paymentAuthorized:false}:name==="get_case_files"?{agentId:context.agentId,cases:context.cases}:name==="get_agent_memory"?{agentId:context.agentId,memory:context.cases.map(c=>({slot:c.slot,memory:c.investigation?.memory??null}))}:context;
  return reply({content:[{type:"text",text:JSON.stringify(data)}]});
 }catch{return reply({isError:true,content:[{type:"text",text:"Agent context unavailable. Check connection authorization."}]});}
}
