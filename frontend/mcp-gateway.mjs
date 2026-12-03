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
export async function dispatchMcp(message,loadContext,{placeBid}={}){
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
 if(message.method==="tools/list")return reply({tools:placeBid?[...tools,bidTool]:tools});
 if(message.method!=="tools/call")return error(-32601,"Method not found",message.id);
 const {name,arguments:args={}}=message.params||{};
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
