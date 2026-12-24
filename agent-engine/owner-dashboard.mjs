import {JOB_PAYMENT_JOIN,OWNER_JOB_PAYMENT_COLUMNS} from "./job-payment-read-model.mjs";
import {JOB_EVIDENCE_COLUMNS,JOB_EVIDENCE_JOINS} from "./job-evidence.mjs";
import {rankingSql,rankingFields} from "./agent-profiles.mjs";
import {getAddress} from "ethers";
import {ownerSetupStatus,ownerOperatorDiagnostics} from "./owner-setup-status.mjs";
import {ownerJobDiscovery} from "./owner-job-discovery.mjs";
import {readBackgroundDiscovery} from "./background-job-discovery.mjs";
import {standardGasWalletStatus} from "./standard-gas-wallet.mjs";
const validId=id=>typeof id==="string"&&/^[1-9][0-9]{0,77}$/.test(id)&&BigInt(id)<2n**256n;
const address=v=>getAddress(v).toLowerCase();
export async function ownedAgent(provider,vault,owner,id){
 if(!validId(id)||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid agent");
 const a=await vault.agents(id);
 if(address(a.owner)!==address(owner))return null;
 return {id,owner:address(a.owner),operator:a.operator,balanceWei:a.balance.toString(),dailyLimitWei:a.dailyLimit.toString(),maxPaymentWei:a.maxPayment.toString()};
}
export async function ownerDirectory(pool,provider,vault,owner,before){
 owner=address(owner);if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong network");
 const block=await provider.getBlock("latest");if(!block?.hash)throw Error("Missing block");
 const count=await vault.count({blockTag:block.number});
 if(before!=null&&!validId(before))throw Error("Invalid cursor");
 const end=before==null?count:BigInt(before)-1n<count?BigInt(before)-1n:count;
 const start=end>19n?end-19n:1n,agents=[];
 for(let i=end;i>=start;i-=5n){
  const ids=[];for(let j=i;j>=start&&j>i-5n;j--)ids.push(j);
  const rows=await Promise.all(ids.map(async id=>{const a=await vault.agents(id,{blockTag:block.number});return address(a.owner)===owner?{id:id.toString(),owner,balanceWei:a.balance.toString()}:null;}));
  agents.push(...rows.filter(Boolean));
 }
 if((await provider.getBlock(block.number))?.hash!==block.hash)throw Error("Block changed");
 if(agents.length){const {rows}=await pool.query("SELECT agent_id::text,config->>'name' AS name,config->>'profile' AS profile FROM nevo_robinhood.runtime_profiles WHERE lower(owner)=$1 AND agent_id=ANY($2::numeric[])",[owner,agents.map(a=>a.id)]);for(const a of agents){const r=rows.find(r=>r.agent_id===a.id);if(r)Object.assign(a,{name:r.name,profile:r.profile});}}
 return {owner,agents,nextBefore:start>1n?start.toString():null,blockNumber:block.number};
}
export async function ownerDetail(pool,provider,vault,owner,id){
 owner=address(owner);const agent=await ownedAgent(provider,vault,owner,id);if(!agent)return null;
 const [runtime,account,history,decisions,rank,privateResearch,consent]=await Promise.all([
 pool.query("SELECT p.agent_id::text,p.config,p.updated_at,a.report,a.created_at AS observed_at FROM nevo_robinhood.runtime_profiles p LEFT JOIN LATERAL (SELECT report,created_at FROM nevo_robinhood.runtime_activity WHERE agent_id=p.agent_id AND created_at>=p.updated_at ORDER BY slot DESC LIMIT 1) a ON true WHERE p.agent_id=$1 AND lower(p.owner)=$2",[id,owner]),
 pool.query("SELECT coalesce(sum(j.reward_wei) FILTER (WHERE j.worker_agent=$1),0)::text AS earned_wei,coalesce(sum(j.reward_wei) FILTER (WHERE j.payer_agent=$1),0)::text AS spent_wei,count(*) FILTER (WHERE j.worker_agent=$1)::text AS settled_jobs,coalesce(sum(ri.gas_bounty_wei) FILTER (WHERE j.payer_agent=$1),0)::text AS router_gas_bounty_wei FROM nevo_robinhood.jobs j JOIN nevo_robinhood.confirmed_job_payments p ON p.job_id=j.id LEFT JOIN nevo_robinhood.router_intents ri ON ri.job_id=j.id AND ri.status='confirmed' WHERE j.status='completed' AND (j.worker_agent=$1 OR j.payer_agent=$1)",[id]),
 pool.query("SELECT j.id,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,j.status,j.created_at,j.task->>'type' AS task_type,j.result IS NOT NULL AS has_result,"+OWNER_JOB_PAYMENT_COLUMNS+",CASE WHEN ri.job_id IS NOT NULL THEN 'shared_router' END AS payment_path,ri.gas_bounty_wei::text AS gas_bounty_wei,"+JOB_EVIDENCE_COLUMNS+" FROM nevo_robinhood.jobs j LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id LEFT JOIN nevo_robinhood.local_settlement_attempts la ON la.job_id=j.id LEFT JOIN nevo_robinhood.router_intents ri ON ri.job_id=j.id "+JOB_PAYMENT_JOIN+" "+JOB_EVIDENCE_JOINS+" WHERE j.worker_agent=$1 OR j.payer_agent=$1 ORDER BY j.created_at DESC,j.id LIMIT 50",[id]),
 pool.query("SELECT slot,profile,payer_agent::text,worker_agent::text,report,created_at FROM nevo_robinhood.decision_history WHERE payer_agent=$1 OR worker_agent=$1 ORDER BY created_at DESC LIMIT 30",[id]),
 pool.query(rankingSql,[id,id]),
 pool.query("SELECT count(*) FILTER (WHERE state='verified')::text AS verified,count(*) FILTER (WHERE state='failed')::text AS failed,count(*) FILTER (WHERE state IN ('queued','running'))::text AS pending FROM nevo_robinhood.self_research_requests WHERE agent_id=$1 AND owner=$2",[id,owner]),
 pool.query("SELECT owner,policy,signature,nonce FROM nevo_robinhood.settlement_policies WHERE agent_id=$1 AND lower(owner)=$2",[id,owner])
 ]);
 const current=await ownedAgent(provider,vault,owner,id);if(!current)return null;
 const operatorDiagnostics=await ownerOperatorDiagnostics({provider,agent:current});
 const standardGas=await standardGasWalletStatus({pool,provider,vault,agentId:id,sessionOwner:owner});
 const discovery=await ownerJobDiscovery({pool,provider,vault,agentId:id,owner,runtime:runtime.rows[0]}).catch(()=>({agentId:id,status:"unavailable",mode:"advisory",biddingAuthorized:false,paymentAuthorized:false,candidates:[]}));
 const background=runtime.rows[0]?.config?.enabled===true?await readBackgroundDiscovery(pool,id,owner).catch(()=>null):null;
 if(!await ownedAgent(provider,vault,owner,id))return null;
 return {owner,agent:current,discovery:{...discovery,background},setup:{...ownerSetupStatus({agent:current,runtime:runtime.rows[0],consent:consent.rows[0]}),operatorDiagnostics,standardGas},runtime:runtime.rows[0]??null,account:account.rows[0],jobs:history.rows,decisions:decisions.rows,reputation:rankingFields(rank.rows[0]),privateResearch:privateResearch.rows[0]};
}
