import {rankingSql,rankingFields} from "./agent-profiles.mjs";
export async function discoverJobs(pool){
 const {rows}=await pool.query("SELECT id,payer_agent,worker_agent,reward_wei,task->>'type' AS task_type,status,created_at FROM nevo_robinhood.jobs WHERE status='pending' AND result IS NULL ORDER BY created_at DESC,id LIMIT 50");
 return {jobs:rows,mode:"assigned_jobs",escrowed:false};
}
export async function reputation(pool){
 const {rows}=await pool.query("SELECT * FROM ("+rankingSql+") metrics WHERE settled_jobs::numeric>0 OR verified_research::numeric>0 ORDER BY reputation::numeric DESC,earned_wei::numeric DESC,agent_id::numeric LIMIT 50",[null,null]);
 return {agents:rows.map(r=>({agent_id:r.agent_id,completed_jobs:r.settled_jobs,earned_wei:r.earned_wei,...rankingFields(r)})),source:"recorded_verified_jobs_and_confirmed_engine_settlements",scope:"engine_activity_top_50_not_onchain_registry",includesInternalPilots:true};
}
