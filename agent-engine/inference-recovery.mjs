// Recover stale reservations conservatively. Never call a provider, release credit,
// or retry an inference whose delivery outcome is unknown.
export async function recoverStaleInference(pool){
 const result=await pool.query(`WITH candidates AS (
 SELECT request_id FROM nevo_robinhood.inference_usage
 WHERE state='reserved' AND created_at<now()-interval '15 minutes'
 ORDER BY created_at,request_id LIMIT 50 FOR UPDATE SKIP LOCKED
 ), changed AS (
 UPDATE nevo_robinhood.inference_usage u SET state='uncertain'
 FROM candidates c WHERE u.request_id=c.request_id AND u.state='reserved'
 RETURNING u.agent_id,u.case_slot,u.request_id,u.reserved_wei
 ), cases AS (
 UPDATE nevo_robinhood.runtime_activity a SET report=jsonb_set(a.report,'{investigation,inference}',
 jsonb_build_object('state','uncertain','reason','stale_reservation','requestId',c.request_id::text,
 'maxCostWei',c.reserved_wei::text,'chargedWei',NULL,'modelCalled',NULL,'paymentAuthorized',false))
 FROM changed c WHERE a.agent_id=c.agent_id AND a.slot=c.case_slot
 AND a.report->'investigation' IS NOT NULL
 AND coalesce(a.report#>>'{investigation,inference,state}','')<>'settled'
 RETURNING a.agent_id
 ) SELECT (SELECT count(*)::int FROM changed) AS recovered,
 (SELECT count(*)::int FROM cases) AS updated_cases`);
 return {recovered:result.rows[0].recovered,updatedCases:result.rows[0].updated_cases};
}
