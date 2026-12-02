export async function agentDirectory(pool,provider,vault){
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const block=await provider.getBlock("latest");if(!block?.hash)throw Error("Missing block");
 const count=await vault.count({blockTag:block.number});
 const start=count>50n?count-49n:1n;
 const {rows}=await pool.query("SELECT j.worker_agent::text AS agent_id,count(*)::text AS settled_jobs,sum(j.reward_wei)::text AS earned_wei FROM nevo_engine.jobs j JOIN nevo_engine.payment_intents p ON p.job_id=j.id WHERE j.status='completed' AND p.status='confirmed' GROUP BY j.worker_agent");
 const metrics=new Map(rows.map(r=>[r.agent_id,r]));
 const agents=[];
 for(let first=start;first<=count;first+=5n){const ids=[];for(let i=first;i<=count&&i<first+5n;i++)ids.push(i);const batch=await Promise.all(ids.map(async i=>{const a=await vault.agents(i,{blockTag:block.number});return {id:i.toString(),owner:a.owner,balanceWei:a.balance.toString(),settledJobs:metrics.get(i.toString())?.settled_jobs||"0",earnedWei:metrics.get(i.toString())?.earned_wei||"0"};}));agents.push(...batch);}
 if((await provider.getBlock(block.number))?.hash!==block.hash)throw Error("Block changed");
 return {agents,totalAgents:count.toString(),blockNumber:block.number,scope:"latest_50_registered_agents",metricsSource:"confirmed_engine_settlements"};
}
