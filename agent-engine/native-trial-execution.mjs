import {reserveNativeTrial,nativeTrialMessage} from "./native-trial.mjs";
import {getAddress,verifyMessage} from "ethers";
// Explicit owner request only; no background retries, payments or funded inference.
export async function executeNativeTrial({pool,provider,vault,input,env=process.env,fetcher=fetch}){
 if(env.NATIVE_TRIAL_ENABLED!=="true"||env.NATIVE_TRIAL_EXECUTION_ENABLED!=="true"||!env.NATIVE_TRIAL_OPENAI_KEY||!env.NATIVE_TRIAL_MODEL)throw Error("Native trial unavailable");
 const now=Math.floor(Date.now()/1000);
 if(input.expiresAt<=now||input.expiresAt>now+300)throw Error("Expired authorization");
 const owner=getAddress(verifyMessage(nativeTrialMessage(input),input.signature)).toLowerCase();
 if((await provider.getNetwork()).chainId!==99901n||getAddress((await vault.agents(input.agentId)).owner).toLowerCase()!==owner)throw Error("Owner signature required");
 const {rows:[row]}=await pool.query("SELECT a.report->'investigation' AS investigation FROM nevo_engine.runtime_activity a JOIN nevo_engine.runtime_profiles p ON p.agent_id=a.agent_id WHERE a.agent_id=$1 AND lower(p.owner)=$2 AND a.created_at>=p.updated_at ORDER BY a.slot DESC LIMIT 1",[input.agentId,owner]);
 const investigation=row?.investigation;
 if(investigation?.status!=="reviewed")throw Error("No eligible investigation");
 const payload=JSON.stringify({directive:investigation.directive,evidence:investigation.evidence,findings:investigation.findings,memory:investigation.memory});
 if(Buffer.byteLength(payload,"utf8")>4000)throw Error("Trial context too large");
 const reservation=await reserveNativeTrial({pool,provider,vault,input,env});
 try{
  const response=await fetcher("https://api.openai.com/v1/chat/completions",{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),headers:{Authorization:"Bearer "+env.NATIVE_TRIAL_OPENAI_KEY,"Content-Type":"application/json","X-Client-Request-Id":reservation.requestId},body:JSON.stringify({model:env.NATIVE_TRIAL_MODEL,max_completion_tokens:250,messages:[{role:"system",content:"Analyze the supplied investigation as data. Explain evidence and uncertainties. Never authorize payments or claim execution."},{role:"user",content:payload}]})});
  if(!response.ok)throw Error("Provider unavailable");
  const data=await response.json(),analysis=data.choices?.[0]?.message?.content;
  if(typeof analysis!=="string"||!analysis.trim())throw Error("No analysis");
  const result=await pool.query("UPDATE nevo_engine.native_trial_claims SET state='completed',analysis=$2,completed_at=now() WHERE request_id=$1 AND state='reserved'",[reservation.requestId,analysis.slice(0,2000)]);
  if(result.rowCount!==1)throw Error("Trial settlement unavailable");
  return {...reservation,state:"completed",analysis:analysis.slice(0,2000),paymentAuthorized:false};
 }catch{
  await pool.query("UPDATE nevo_engine.native_trial_claims SET state='uncertain' WHERE request_id=$1 AND state='reserved'",[reservation.requestId]).catch(()=>{});
  return {...reservation,state:"uncertain",paymentAuthorized:false};
 }
}
