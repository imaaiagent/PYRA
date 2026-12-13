import {getAddress} from "ethers";
import {externalOwnerAllowed} from "./external-agents.mjs";
import {verifyExternalSnapshot} from "./external-job-verification.mjs";
// Reviews never approve jobs or create payment intents. Optional preparation copies only freshly verified results.
export async function runAutonomousReviews({pool,provider,vault,env=process.env,limit=5}){
 if(env.EXTERNAL_AGENT_ENABLED!=="true"||env.EXTERNAL_AUTONOMY_ENABLED!=="true"||env.EXTERNAL_AUTO_REVIEW_ENABLED!=="true")return 0;
 if(!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error("Invalid batch limit");
 const {rows}=await pool.query("SELECT p.job_id FROM nevo_robinhood.external_job_proposals p JOIN nevo_robinhood.jobs j ON j.id=p.job_id JOIN nevo_robinhood.external_autonomy_policies a ON a.agent_id=p.worker_agent JOIN nevo_robinhood.external_agent_connections c ON c.agent_id=a.agent_id JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=a.agent_id LEFT JOIN nevo_robinhood.external_evidence_checks e ON e.job_id=p.job_id WHERE j.status='pending' AND j.result IS NULL AND a.enabled AND NOT c.revoked AND c.expires_at>now() AND c.token_digest=a.token_digest AND p.owner=a.owner AND c.owner=a.owner AND lower(r.owner)=a.owner AND r.config->>'enabled'='true' AND (e.checked_at IS NULL OR e.checked_at<now()-interval '5 minutes') ORDER BY e.checked_at NULLS FIRST,p.created_at,p.job_id LIMIT $1",[limit]);
 let count=0;
 for(const candidate of rows){
 const client=await pool.connect();
 try{
 await client.query("BEGIN");
 const {rows:[row]}=await client.query("SELECT p.job_id,p.worker_agent::text,p.owner,p.result_text,p.result_digest,p.created_at AS proposal_created,j.id,j.status,j.task,j.created_at AS job_created FROM nevo_robinhood.external_job_proposals p JOIN nevo_robinhood.jobs j ON j.id=p.job_id JOIN nevo_robinhood.external_autonomy_policies a ON a.agent_id=p.worker_agent JOIN nevo_robinhood.external_agent_connections c ON c.agent_id=a.agent_id JOIN nevo_robinhood.runtime_profiles r ON r.agent_id=a.agent_id WHERE p.job_id=$1 AND j.worker_agent=p.worker_agent AND j.status='pending' AND j.result IS NULL AND a.enabled AND NOT c.revoked AND c.expires_at>now() AND c.token_digest=a.token_digest AND p.owner=a.owner AND c.owner=a.owner AND lower(r.owner)=a.owner AND r.config->>'enabled'='true' FOR UPDATE OF p,j,a,c,r SKIP LOCKED",[candidate.job_id]);
 if(!row||!externalOwnerAllowed(row.owner,env)){await client.query("ROLLBACK");continue;}
 const {rows:[recent]}=await client.query("SELECT job_id FROM nevo_robinhood.external_evidence_checks WHERE job_id=$1 AND checked_at>=now()-interval '5 minutes'",[row.job_id]);
 if(recent){await client.query("ROLLBACK");continue;}
 let evidence=null;
 try{
 const agent=await vault.agents(row.worker_agent);
 if(getAddress(agent.owner).toLowerCase()!==row.owner)throw Error("Owner mismatch");
 evidence=await verifyExternalSnapshot({provider,proposal:{...row,created_at:row.proposal_created},job:{...row,created_at:row.job_created}});
 }catch{/* Unknown or invalid evidence stays unverified; retry later. */}
 await client.query("INSERT INTO nevo_robinhood.external_evidence_checks(job_id,result_digest,evidence) VALUES($1,$2,$3::jsonb) ON CONFLICT(job_id) DO UPDATE SET result_digest=EXCLUDED.result_digest,evidence=EXCLUDED.evidence,checked_at=now()",[row.job_id,row.result_digest,evidence?JSON.stringify(evidence):null]);
 if(evidence&&env.EXTERNAL_PREPARE_VERIFIED_RESULTS_ENABLED==="true"){
 const result={result:JSON.parse(row.result_text),digest:row.result_digest,paymentAuthorized:false};
 await client.query("UPDATE nevo_robinhood.jobs SET result=$2::jsonb WHERE id=$1 AND status='pending' AND result IS NULL",[row.job_id,JSON.stringify(result)]);
 }
 await client.query("COMMIT");count++;
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
 }
 return count;
}
