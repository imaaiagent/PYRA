// Smoke-test a user-authorized remote MCP connection without invoking inference.
const endpoint=process.env.NEVOCOPS_MCP_URL;
const token=process.env.NEVOCOPS_MCP_TOKEN;
if(!endpoint||!/^nevo_[0-9a-f]{64}$/.test(token||""))throw Error("Set NEVOCOPS_MCP_URL and NEVOCOPS_MCP_TOKEN");
const url=new URL(endpoint);
if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash||url.pathname!=="/mcp")throw Error("Use the trusted HTTPS NEVOCOPS MCP endpoint");
let id=0,version;
async function rpc(method,params={},notification=false){
 const body={jsonrpc:"2.0",method,params,...(notification?{}:{id:++id})};
 const res=await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json, text/event-stream",...(version?{"MCP-Protocol-Version":version}:{})},body:JSON.stringify(body)});
 if(notification){if(res.status!==202)throw Error("Notification rejected");return;}
 if(!res.ok)throw Error("MCP HTTP status "+res.status);
 const data=await res.json();
 if(data.jsonrpc!=="2.0"||data.id!==body.id||data.error||!data.result)throw Error("MCP request failed: "+method);
 return data.result;
}
const init=await rpc("initialize",{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"nevocops-smoke",version:"1.0.0"}});
if(!["2025-03-26","2025-06-18","2025-11-25"].includes(init.protocolVersion)||init.serverInfo?.name!=="nevocops")throw Error("Unexpected MCP server");
version=init.protocolVersion;
await rpc("notifications/initialized",{},true);
const {tools}=await rpc("tools/list");
const expected=["get_agent_context","get_case_files","get_agent_memory","discover_jobs","get_agent_balance","get_opportunities"];
if(!Array.isArray(tools)||!expected.every(name=>tools.some(t=>t.name===name&&t.annotations?.readOnlyHint===true)))throw Error("Required read-only tools unavailable");
for(const name of expected){
 const result=await rpc("tools/call",{name,arguments:{}});
 if(result.isError||!Array.isArray(result.content))throw Error("Tool unavailable: "+name);
 console.log("PASS "+name);
}
console.log("MCP smoke passed. No inference or payment requested.");
