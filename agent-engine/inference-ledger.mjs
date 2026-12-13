// Internal ledger only. No funding, model invocation, or on-chain transfers.
const wei=(v,positive=false)=>{if(typeof v!=="string"||!/^(0|[1-9][0-9]{0,77})$/.test(v)||BigInt(v)>=2n**256n||(positive&&v==="0"))throw Error("Invalid amount");return BigInt(v);};
const uuid=v=>{if(typeof v!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))throw Error("Invalid request ID");return v.toLowerCase();};
const tokens=v=>{if(!Number.isSafeInteger(v)||v<0)throw Error("Invalid token usage");return v;};
async function transaction(pool,fn){
 const client=await pool.connect();
 try{await client.query("BEGIN");const result=await fn(client);await client.query("COMMIT");return result;}
 catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
async function lockAccount(client,agentId){
 const {rows:[account]}=await client.query("SELECT available_wei::text,daily_limit_wei::text FROM nevo_robinhood.inference_accounts WHERE agent_id=$1 FOR UPDATE",[agentId]);
 if(!account)throw Error("No inference account");return account;
}
export async function reserveInference(pool,{agentId,requestId,slot,maxCostWei}){
 wei(agentId,true);requestId=uuid(requestId);const amount=wei(maxCostWei,true);
 if(!Number.isSafeInteger(slot)||slot<0)throw Error("Invalid case slot");
 return transaction(pool,async client=>{
  const account=await lockAccount(client,agentId);
  const {rows:[prior]}=await client.query("SELECT request_id, reserved_wei::text,state FROM nevo_robinhood.inference_usage WHERE agent_id=$1 AND case_slot=$2",[agentId,slot]);
  if(prior){if(prior.request_id!==requestId||prior.reserved_wei!==maxCostWei)throw Error("Case already reserved");return {requestId,state:prior.state,created:false};}
  if(BigInt(account.available_wei)<amount)throw Error("Insufficient inference balance");
  const {rows:[daily]}=await client.query("SELECT coalesce(sum(CASE WHEN state='settled' THEN actual_wei ELSE reserved_wei END),0)::text AS used FROM nevo_robinhood.inference_usage WHERE agent_id=$1 AND budget_day=(now() AT TIME ZONE 'UTC')::date AND state IN ('reserved','settled','uncertain')",[agentId]);
  if(BigInt(daily.used)+amount>BigInt(account.daily_limit_wei))throw Error("Daily inference limit exceeded");
  await client.query("INSERT INTO nevo_robinhood.inference_usage(request_id,agent_id,case_slot,reserved_wei) VALUES($1,$2,$3,$4)",[requestId,agentId,slot,maxCostWei]);
  await client.query("UPDATE nevo_robinhood.inference_accounts SET available_wei=available_wei-$2,updated_at=now() WHERE agent_id=$1",[agentId,maxCostWei]);
  return {requestId,state:"reserved",created:true};
 });
}
// An uncertain request remains reserved until a trusted reconciliation completes it.
// Call release only when it is established that no provider charge occurred.
export async function resolveInference(pool,{agentId,requestId,state,actualCostWei,inputTokens,outputTokens,caseResult}){
 wei(agentId,true);requestId=uuid(requestId);
 if(!["settled","released","uncertain"].includes(state))throw Error("Invalid resolution");
 const actual=state==="settled"?wei(actualCostWei):null;
 if(state==="settled"){tokens(inputTokens);tokens(outputTokens);}
 return transaction(pool,async client=>{
  await lockAccount(client,agentId);
  const {rows:[row]}=await client.query("SELECT state,reserved_wei::text,actual_wei::text,input_tokens::text,output_tokens::text FROM nevo_robinhood.inference_usage WHERE agent_id=$1 AND request_id=$2 FOR UPDATE",[agentId,requestId]);
  if(!row)throw Error("Unknown inference request");
  if(row.state===state){if(state==="settled"&&(row.actual_wei!==actualCostWei||row.input_tokens!==String(inputTokens)||row.output_tokens!==String(outputTokens)))throw Error("Settlement mismatch");return {requestId,state,changed:false};}
  if(!["reserved","uncertain"].includes(row.state))throw Error("Inference already resolved");
  if(caseResult!==undefined){
   if(state!=="settled"||caseResult.state!=="settled"||caseResult.requestId!==requestId||caseResult.chargedWei!==actualCostWei||caseResult.inputTokens!==inputTokens||caseResult.outputTokens!==outputTokens||caseResult.paymentAuthorized!==false)throw Error("Invalid case settlement result");
   const serialized=JSON.stringify(caseResult);
   if(Buffer.byteLength(serialized,"utf8")>12000)throw Error("Case result too large");
   const updated=await client.query("UPDATE nevo_robinhood.runtime_activity a SET report=jsonb_set(a.report,'{investigation,inference}',$3::jsonb) FROM nevo_robinhood.inference_usage u WHERE u.agent_id=$1 AND u.request_id=$2 AND a.agent_id=u.agent_id AND a.slot=u.case_slot AND a.report->'investigation' IS NOT NULL",[agentId,requestId,serialized]);
   if(updated.rowCount!==1)throw Error("Missing persisted case for settlement");
  }
  const reserved=BigInt(row.reserved_wei);
  if(actual!==null&&actual>reserved)throw Error("Actual cost exceeds reservation");
  const refund=state==="released"?reserved:state==="settled"?reserved-actual:0n;
  await client.query("UPDATE nevo_robinhood.inference_usage SET state=$3,actual_wei=$4,input_tokens=$5,output_tokens=$6 WHERE agent_id=$1 AND request_id=$2",[agentId,requestId,state,actual?.toString()??null,state==="settled"?inputTokens:null,state==="settled"?outputTokens:null]);
  if(refund>0n)await client.query("UPDATE nevo_robinhood.inference_accounts SET available_wei=available_wei+$2,updated_at=now() WHERE agent_id=$1",[agentId,refund.toString()]);
  return {requestId,state,changed:true,refundWei:refund.toString()};
 });
}
