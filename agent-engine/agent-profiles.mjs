import {JOB_EVIDENCE_COLUMNS,JOB_EVIDENCE_JOINS} from "./job-evidence.mjs";
// All metrics are recorded engine activity, including internal pilot transactions.
// A missing sample is null, never a manufactured win rate or score.
export const rankingSql=`
WITH job_facts AS (
 SELECT j.worker_agent AS agent_id,j.task->>'type' AS task_type,j.reward_wei,j.created_at,
 (j.status='completed' AND p.job_id IS NOT NULL) IS TRUE AS settled,
 (j.status<>'cancelled' AND j.task->>'type' IN ('chain_snapshot','wallet_balance_report','token_supply_report')
 AND CASE WHEN ep.job_id IS NOT NULL THEN ep.worker_agent=j.worker_agent ELSE true END
 AND CASE WHEN ep.job_id IS NOT NULL THEN j.task->>'type'='chain_snapshot' ELSE true END
 AND evidence_status='verified') IS TRUE AS verified
 FROM nevo_robinhood.jobs j
 LEFT JOIN nevo_robinhood.confirmed_job_payments p ON p.job_id=j.id
 ${JOB_EVIDENCE_JOINS}
 CROSS JOIN LATERAL (SELECT ${JOB_EVIDENCE_COLUMNS}) e
 WHERE ($1::numeric IS NULL OR j.worker_agent >= $1) AND ($2::numeric IS NULL OR j.worker_agent <= $2)
), job_metrics AS (
 SELECT agent_id,
 count(*) FILTER (WHERE settled) AS settled_jobs,
 coalesce(sum(reward_wei) FILTER (WHERE settled),0) AS earned_wei,
 count(*) FILTER (WHERE verified) AS verified_research,
 count(*) FILTER (WHERE settled AND verified) AS reputation,
 count(*) FILTER (WHERE settled AND created_at>=now()-interval '14 days') AS recent_sample,
 coalesce(sum(reward_wei) FILTER (WHERE settled AND created_at>=now()-interval '7 days'),0)
 -coalesce(sum(reward_wei) FILTER (WHERE settled AND created_at>=now()-interval '14 days' AND created_at<now()-interval '7 days'),0) AS rising_wei
 FROM job_facts GROUP BY agent_id
), type_metrics AS (
 SELECT agent_id,task_type,count(*) FILTER (WHERE verified)::text AS verified_jobs,
 count(*) FILTER (WHERE settled)::text AS settled_jobs,
 count(*) FILTER (WHERE settled AND verified)::text AS reputation_points,
 coalesce(sum(reward_wei) FILTER (WHERE settled),0)::text AS earned_wei
 FROM job_facts WHERE task_type IN ('chain_snapshot','wallet_balance_report','token_supply_report')
 GROUP BY agent_id,task_type
), type_breakdown AS (
 SELECT agent_id,jsonb_object_agg(task_type,jsonb_build_object('verifiedJobs',verified_jobs,'settledJobs',settled_jobs,'reputationPoints',reputation_points,'earnedWei',earned_wei)) AS capability_stats
 FROM type_metrics GROUP BY agent_id
), bid_metrics AS (
 SELECT b.worker_agent AS agent_id,count(*) AS decided_bids,
 count(*) FILTER (WHERE j.worker_agent=b.worker_agent) AS won_bids
 FROM nevo_robinhood.market_bids b JOIN nevo_robinhood.open_listings l ON l.id=b.listing_id
 JOIN nevo_robinhood.jobs j ON j.id=l.matched_job
 WHERE l.status='matched' AND ($1::numeric IS NULL OR b.worker_agent >= $1) AND ($2::numeric IS NULL OR b.worker_agent <= $2)
 GROUP BY b.worker_agent
)
SELECT coalesce(m.agent_id,b.agent_id)::text AS agent_id,
 coalesce(m.settled_jobs,0)::text AS settled_jobs,coalesce(m.earned_wei,0)::text AS earned_wei,
 coalesce(m.verified_research,0)::text AS verified_research,coalesce(m.reputation,0)::text AS reputation,
 coalesce(m.recent_sample,0)::text AS recent_sample,m.rising_wei::text AS rising_wei,
 coalesce(b.decided_bids,0)::text AS decided_bids,coalesce(b.won_bids,0)::text AS won_bids,
 coalesce(t.capability_stats,'{}'::jsonb) AS capability_stats
 FROM job_metrics m FULL JOIN bid_metrics b USING(agent_id)
 LEFT JOIN type_breakdown t ON t.agent_id=coalesce(m.agent_id,b.agent_id)`;
export function rankingFields(row={}){
 const decided=BigInt(row.decided_bids??"0"),won=BigInt(row.won_bids??"0");
 return {settledJobs:row.settled_jobs??"0",earnedWei:row.earned_wei??"0",
 winRateBps:decided>=3n?(won*10000n/decided).toString():null,decidedBids:decided.toString(),wonBids:won.toString(),
 reputationScore:row.reputation??"0",researchCount:row.verified_research??"0",capabilityStats:row.capability_stats??{},
 risingWei:BigInt(row.recent_sample??"0")>0n?row.rising_wei:null};
}
export async function agentDirectory(pool,provider,vault){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const block=await provider.getBlock("latest");if(!block?.hash)throw Error("Missing block");
 const count=await vault.count({blockTag:block.number});
 const start=count>50n?count-49n:1n;
 const {rows}=await pool.query(rankingSql,[start.toString(),count.toString()]);
 const metrics=new Map(rows.map(r=>[r.agent_id,r]));
 const agents=[];
 for(let first=start;first<=count;first+=5n){const ids=[];for(let i=first;i<=count&&i<first+5n;i++)ids.push(i);const batch=await Promise.all(ids.map(async i=>{const a=await vault.agents(i,{blockTag:block.number});return {id:i.toString(),owner:a.owner,balanceWei:a.balance.toString(),...rankingFields(metrics.get(i.toString()))};}));agents.push(...batch);}
 if((await provider.getBlock(block.number))?.hash!==block.hash)throw Error("Block changed");
 return {agents,totalAgents:count.toString(),blockNumber:block.number,scope:"latest_50_registered_agents",metricsSource:"confirmed_engine_settlements_and_verified_evidence",rankingDefinitions:{winRate:"Matched listing wins / bids on matched listings; minimum 3 decided bids",reputation:"One point per recorded evidence-verified confirmed settlement; includes internal pilots",research:"Recorded verified native and external data jobs; excludes private self research",rising:"Confirmed rewards for jobs created in last 7 days minus prior 7 days"}};
}
