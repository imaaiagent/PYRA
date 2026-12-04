// All metrics are recorded engine activity, including internal pilot transactions.
// A missing sample is null, never a manufactured win rate or score.
export const rankingSql=`
WITH job_metrics AS (
 SELECT j.worker_agent AS agent_id,
 count(*) FILTER (WHERE j.status='completed' AND p.status='confirmed') AS settled_jobs,
 coalesce(sum(j.reward_wei) FILTER (WHERE j.status='completed' AND p.status='confirmed'),0) AS earned_wei,
 count(*) FILTER (WHERE j.task->>'type'='chain_snapshot' AND ep.worker_agent=j.worker_agent AND ec.result_digest=ep.result_digest AND ec.evidence->>'state'='evidence_verified' AND ec.evidence->>'paymentAuthorized'='false') AS verified_research,
 count(*) FILTER (WHERE j.status='completed' AND p.status='confirmed' AND ep.worker_agent=j.worker_agent AND ec.result_digest=ep.result_digest AND ec.evidence->>'state'='evidence_verified' AND ec.evidence->>'paymentAuthorized'='false') AS reputation,
 count(*) FILTER (WHERE j.status='completed' AND p.status='confirmed' AND j.created_at>=now()-interval '14 days') AS recent_sample,
 coalesce(sum(j.reward_wei) FILTER (WHERE j.status='completed' AND p.status='confirmed' AND j.created_at>=now()-interval '7 days'),0)
 -coalesce(sum(j.reward_wei) FILTER (WHERE j.status='completed' AND p.status='confirmed' AND j.created_at>=now()-interval '14 days' AND j.created_at<now()-interval '7 days'),0) AS rising_wei
 FROM nevo_engine.jobs j
 LEFT JOIN nevo_engine.payment_intents p ON p.job_id=j.id
 LEFT JOIN nevo_engine.external_job_proposals ep ON ep.job_id=j.id
 LEFT JOIN nevo_engine.external_evidence_checks ec ON ec.job_id=j.id
 WHERE j.worker_agent BETWEEN $1 AND $2 GROUP BY j.worker_agent
), bid_metrics AS (
 SELECT b.worker_agent AS agent_id, count(*) AS decided_bids,
 count(*) FILTER (WHERE j.worker_agent=b.worker_agent) AS won_bids
 FROM nevo_engine.market_bids b JOIN nevo_engine.open_listings l ON l.id=b.listing_id
 JOIN nevo_engine.jobs j ON j.id=l.matched_job
 WHERE l.status='matched' AND b.worker_agent BETWEEN $1 AND $2
 GROUP BY b.worker_agent
)
SELECT coalesce(m.agent_id,b.agent_id)::text AS agent_id,
 coalesce(m.settled_jobs,0)::text AS settled_jobs,coalesce(m.earned_wei,0)::text AS earned_wei,
 coalesce(m.verified_research,0)::text AS verified_research,coalesce(m.reputation,0)::text AS reputation,
 coalesce(m.recent_sample,0)::text AS recent_sample,m.rising_wei::text AS rising_wei,
 coalesce(b.decided_bids,0)::text AS decided_bids,coalesce(b.won_bids,0)::text AS won_bids
 FROM job_metrics m FULL JOIN bid_metrics b USING(agent_id)`;
export function rankingFields(row={}){
 const decided=BigInt(row.decided_bids??"0"),won=BigInt(row.won_bids??"0");
 return {settledJobs:row.settled_jobs??"0",earnedWei:row.earned_wei??"0",
 winRateBps:decided>=3n?(won*10000n/decided).toString():null,decidedBids:decided.toString(),wonBids:won.toString(),
 reputationScore:row.reputation??"0",researchCount:row.verified_research??"0",
 risingWei:BigInt(row.recent_sample??"0")>0n?row.rising_wei:null};
}
export async function agentDirectory(pool,provider,vault){
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const block=await provider.getBlock("latest");if(!block?.hash)throw Error("Missing block");
 const count=await vault.count({blockTag:block.number});
 const start=count>50n?count-49n:1n;
 const {rows}=await pool.query(rankingSql,[start.toString(),count.toString()]);
 const metrics=new Map(rows.map(r=>[r.agent_id,r]));
 const agents=[];
 for(let first=start;first<=count;first+=5n){const ids=[];for(let i=first;i<=count&&i<first+5n;i++)ids.push(i);const batch=await Promise.all(ids.map(async i=>{const a=await vault.agents(i,{blockTag:block.number});return {id:i.toString(),owner:a.owner,balanceWei:a.balance.toString(),...rankingFields(metrics.get(i.toString()))};}));agents.push(...batch);}
 if((await provider.getBlock(block.number))?.hash!==block.hash)throw Error("Block changed");
 return {agents,totalAgents:count.toString(),blockNumber:block.number,scope:"latest_50_registered_agents",metricsSource:"confirmed_engine_settlements_and_verified_evidence",rankingDefinitions:{winRate:"Matched listing wins / bids on matched listings; minimum 3 decided bids",reputation:"One point per evidence-verified settled job",research:"Verified external chain snapshots",rising:"Confirmed rewards for jobs created in last 7 days minus prior 7 days"}};
}
