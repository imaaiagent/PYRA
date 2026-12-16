import {verifyRegisteredTask} from "./capability-registry.mjs";
const hash=x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
// Called within the native worker's locked job transaction. The registry
// verifies the exact result before either result or evidence is persisted.
export async function publishNativeResult(client,job,output,provider,verify=verifyRegisteredTask){
 if(!job?.id||!job.task?.type||!hash(output?.digest)||output.paymentAuthorized!==false)throw Error("Invalid native result");
 // A native snapshot must be produced within the job window. A cached
 // pre-job block is not payable evidence; leave the job queued for new work.
 if(job.task.type==="chain_snapshot"&&job.created_at!=null){
 const created=new Date(job.created_at).getTime(),timestamp=output.result?.timestamp;
 if(!Number.isFinite(created)||!Number.isSafeInteger(timestamp)||timestamp<Math.ceil(created/1000))throw Error("Snapshot predates job");
 }
 const evidence=await verify(job.task,output,provider);
 if(evidence?.state!=="evidence_verified"||evidence.taskType!==job.task.type||evidence.resultDigest!==output.digest||evidence.paymentAuthorized!==false)throw Error("Native evidence mismatch");
 const written=await client.query("UPDATE nevo_robinhood.jobs SET result=$1::jsonb WHERE id=$2 AND status='pending' AND result IS NULL",[JSON.stringify(output),job.id]);
 if(written.rowCount!==1)throw Error("Native result claim lost");
 const recorded=await client.query("INSERT INTO nevo_robinhood.native_job_evidence(job_id,task_type,result_digest,evidence,checked_at) VALUES($1,$2,$3,$4::jsonb,clock_timestamp())",[job.id,job.task.type,output.digest,JSON.stringify(evidence)]);
 if(recorded.rowCount!==1)throw Error("Native evidence write failed");
 return evidence;
}
// Shared projection for job history and detail. External proof is bound to
// the proposal digest and, if prepared, the persisted result digest as well.
// This is a record of a past check, not current finality or payment permission.
export const JOB_EVIDENCE_JOINS=" LEFT JOIN nevo_robinhood.external_job_proposals ep ON ep.job_id=j.id LEFT JOIN nevo_robinhood.external_evidence_checks ec ON ec.job_id=j.id LEFT JOIN nevo_robinhood.native_job_evidence ne ON ne.job_id=j.id ";
const nativeValid="ne.task_type=j.task->>'type' AND ne.result_digest=j.result->>'digest' AND j.result->>'paymentAuthorized'='false' AND ne.evidence->>'state'='evidence_verified' AND ne.evidence->>'taskType'=ne.task_type AND ne.evidence->>'resultDigest'=ne.result_digest AND ne.evidence->>'paymentAuthorized'='false'";
const externalValid="ec.result_digest=ep.result_digest AND ec.evidence->>'state'='evidence_verified' AND ec.evidence->>'resultDigest'=ec.result_digest AND ec.evidence->>'paymentAuthorized'='false' AND (j.result IS NULL OR (j.result->>'digest'=ec.result_digest AND j.result->>'paymentAuthorized'='false'))";
export const JOB_EVIDENCE_COLUMNS=`ep.job_id IS NOT NULL AS external_submitted, CASE WHEN ep.job_id IS NOT NULL THEN ec.checked_at ELSE ne.checked_at END AS evidence_checked_at, CASE WHEN ep.job_id IS NOT NULL THEN CASE WHEN ec.checked_at IS NULL THEN 'not_checked' WHEN ${externalValid} THEN 'verified' ELSE 'not_verified' END WHEN ne.checked_at IS NULL THEN 'not_checked' WHEN ${nativeValid} THEN 'verified' ELSE 'not_verified' END AS evidence_status, CASE WHEN ep.job_id IS NOT NULL AND ec.checked_at IS NOT NULL THEN 'external_snapshot_review' WHEN ep.job_id IS NULL AND ne.checked_at IS NOT NULL THEN 'native_registry_review' ELSE NULL END AS evidence_source, CASE WHEN ep.job_id IS NOT NULL AND (${externalValid}) THEN ec.result_digest WHEN ep.job_id IS NULL AND (${nativeValid}) THEN ne.result_digest ELSE NULL END AS evidence_result_digest`;
