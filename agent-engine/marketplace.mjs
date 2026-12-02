export async function discoverJobs(pool){
 const {rows}=await pool.query("SELECT id,payer_agent,worker_agent,reward_wei,task->>'type' AS task_type,status,created_at FROM nevo_engine.jobs WHERE status='pending' AND result IS NULL ORDER BY created_at DESC,id LIMIT 50");
 return {jobs:rows,mode:"assigned_jobs",escrowed:false};
}
export async function reputation(pool){
 const {rows}=await pool.query("SELECT j.worker_agent AS agent_id,COUNT(*)::text AS completed_jobs,SUM(j.reward_wei)::text AS earned_wei FROM nevo_engine.jobs j JOIN nevo_engine.payment_intents p ON p.job_id=j.id WHERE j.status='completed' AND p.status='confirmed' GROUP BY j.worker_agent ORDER BY SUM(j.reward_wei) DESC,j.worker_agent LIMIT 50");
 return {agents:rows,source:"confirmed_engine_settlements"};
}
