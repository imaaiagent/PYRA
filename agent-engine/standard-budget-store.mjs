import {Contract,getAddress,keccak256} from "ethers";
import {ROUTER_ABI,prepareRouterCandidate} from "./router-settlement.mjs";
import {readStandardGasWallet} from "./standard-gas-wallet.mjs";
import {verifyStandardBudget,verifyStandardBudgetRevocation,assessBudgetReservation,deriveBudgetJobConsent} from "./standard-agent-budget.mjs";
const addr=x=>getAddress(x).toLowerCase();
const vaultAbi=["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"];
const gasAbi=["function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)"];
function local(provider,env){if(env.STANDARD_AGENT_LOCAL_TEST!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_AGENT_EXECUTION_ENABLED==="true"||env.ROUTER_RUNTIME_ENABLED==="true"||env.ROUTER_BROADCAST_PILOT_ENABLED==="true"||provider._getConnection().url!=="http://127.0.0.1:18545")throw Error("Budget storage pilot disabled");}
async function locked(pool,fn){const c=await pool.connect();try{await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");const r=await fn(c);await c.query("COMMIT");return r;}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}}
async function observe({client,provider,b,env}){
 const vault=new Contract(b.vault,vaultAbi,provider),router=new Contract(b.router,[...ROUTER_ABI,...gasAbi],provider);
 const checked=await readStandardGasWallet({pool:client,provider,vault,routerContract:router,agentId:b.payer,sessionOwner:b.owner,env});
 if(checked.binding.gasWallet!==addr(b.gasWallet)||checked.vaultOperator!==addr(b.router))throw Error("Budget wallet mismatch");
 const head=await provider.getBlock("latest"),at={blockTag:head.number},a=await vault.agents(b.payer,at),p=await router.policy(b.payer,at),g=await router.gasPolicies(b.payer,at);
 const codeHash=keccak256(await provider.getCode(b.router,head.number)),gasWalletBalanceWei=await provider.getBalance(b.gasWallet,head.number);
 if(!head.hash||addr(a.owner)!==addr(b.owner)||addr(a.operator)!==addr(b.router)||addr(p.owner)!==addr(b.owner)||addr(p.terms.verifier)!==addr(b.verifier)||String(p.epoch)!==b.epoch||g.bounty!==0n||codeHash!==b.routerCodeHash||BigInt(b.expiresAt)>p.terms.expiresAt||BigInt(b.maxRewardWei)>a.maxPayment||BigInt(b.maxRewardWei)>p.terms.maxPayment||BigInt(b.dailyRewardWei)>a.dailyLimit||BigInt(b.dailyRewardWei)>p.terms.dailyLimit||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Budget exceeds chain policy");
 for(const worker of b.workers)if(!await router.recipientAllowed(b.payer,b.epoch,worker,at))throw Error("Budget recipient not allowed on chain");
 return {head,policy:p,observed:{chainId:4663,owner:a.owner,vault:await router.vault(at),router:b.router,verifier:p.terms.verifier,gasWallet:checked.binding.gasWallet,vaultOperator:a.operator,routerCodeHash:codeHash,epoch:String(p.epoch),reviewedCode:true,signerBindingVerified:true,legacyBroadcastDisabled:true,gasBountyWei:g.bounty,vaultBalanceWei:a.balance,gasWalletBalanceWei}};
}
export async function saveStandardBudgetLocal({pool,provider,budget:b,signature,env}){
 local(provider,env);return locked(pool,async client=>{
 const {head,policy,observed}=await observe({client,provider,b,env});
 const budgetId=verifyStandardBudget(b,signature,head.timestamp);
 if(BigInt(b.totalRewardWei)>policy.terms.totalLimit-policy.spentTotal||BigInt(b.totalRewardWei)>observed.vaultBalanceWei||BigInt(b.totalGasWei)>observed.gasWalletBalanceWei)throw Error("Budget exceeds available funds");
 const {rows:[pending]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE payer_agent=$1 AND status='reserved') OR EXISTS(SELECT 1 FROM nevo_robinhood.standard_budget_reservations r JOIN nevo_robinhood.standard_budgets b USING(budget_id) WHERE b.payer_agent=$1) AS blocked",[b.payer]);
 if(pending.blocked)throw Error("Prior reservations require review");
 await client.query("INSERT INTO nevo_robinhood.standard_budgets(budget_id,payer_agent,epoch,budget,signature) VALUES($1,$2,$3,$4,$5)",[budgetId,b.payer,b.epoch,JSON.stringify(b),signature.toLowerCase()]);
 return {status:"budget_saved_local",budgetId,paymentAuthorized:false,broadcast:false};
 });
}
export async function reserveStandardBudgetJobLocal({pool,provider,budgetId,jobId,deadline,env}){
 local(provider,env);return locked(pool,async client=>{
 const {rows:[j]}=await client.query("SELECT id FROM nevo_robinhood.jobs WHERE id=$1 AND status='pending' FOR UPDATE",[jobId]);
 if(!j)throw Error("Budget job unavailable");
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.standard_budgets WHERE budget_id=$1 FOR UPDATE",[budgetId]);
 if(!r)throw Error("Budget unavailable");
 const b=r.budget;
 const {rows:[rev]}=await client.query("SELECT budget_id FROM nevo_robinhood.standard_budget_revocations WHERE budget_id=$1",[budgetId]);
 if(rev)throw Error("Budget revoked");
 const {head,observed}=await observe({client,provider,b,env});
 const candidate=await prepareRouterCandidate({pool:client,provider,routerAddress:b.router,routerCodeHash:b.routerCodeHash,vaultAddress:b.vault,jobId,sessionOwner:b.owner,deadline});
 if(candidate.head.hash!==head.hash||candidate.typed.message.epoch!==b.epoch||addr(candidate.verifier)!==addr(b.verifier))throw Error("Budget candidate changed");
 const {rows:prior}=await client.query('SELECT budget_id AS "budgetId",job_id AS "jobId",usage_day::text AS day,reward_wei::text AS "rewardWei",maximum_gas_wei::text AS "maximumGasWei" FROM nevo_robinhood.standard_budget_reservations WHERE budget_id=$1',[budgetId]);
 const m=candidate.typed.message;
 const result=assessBudgetReservation({budget:b,signature:r.signature,now:head.timestamp,job:{id:jobId,payer:m.payer,worker:m.worker,rewardWei:m.reward,maximumGasWei:b.maxGasWei,evidenceVerified:true,unpaid:true,deadline},observed,reservations:prior.map(p=>({...p,day:Number(p.day)}))});
 if(result.budgetId!==budgetId)throw Error("Budget identity mismatch");
 const reservedReward=prior.reduce((s,p)=>s+BigInt(p.rewardWei),0n),reservedGas=prior.reduce((s,p)=>s+BigInt(p.maximumGasWei),0n);
 if(reservedReward+BigInt(result.rewardWei)>observed.vaultBalanceWei||reservedGas+BigInt(result.maximumGasWei)>observed.gasWalletBalanceWei)throw Error("Insufficient unreserved funds");
 await client.query("INSERT INTO nevo_robinhood.standard_budget_reservations(job_id,budget_id,usage_day,reward_wei,maximum_gas_wei,deadline,voucher_digest) VALUES($1,$2,$3,$4,$5,$6,$7)",[jobId,budgetId,result.day,result.rewardWei,result.maximumGasWei,deadline,candidate.typed.digest]);
 return {...result,status:"reserved_review_only"};
 });
}
export async function revokeStandardBudgetLocal({pool,provider,budgetId,signature,env}){
 local(provider,env);return locked(pool,async client=>{
 const {rows:[r]}=await client.query("SELECT budget,signature FROM nevo_robinhood.standard_budgets WHERE budget_id=$1 FOR UPDATE",[budgetId]);
 if(!r||verifyStandardBudgetRevocation(r.budget,signature)!==budgetId)throw Error("Invalid revocation");
 await client.query("INSERT INTO nevo_robinhood.standard_budget_revocations(budget_id,signature) VALUES($1,$2) ON CONFLICT DO NOTHING",[budgetId,signature.toLowerCase()]);
 return {status:"revoked_local",budgetId,paymentAuthorized:false,broadcast:false};
 });
}

// Called only inside the existing job/advisory lock. No new reservation or signing.
export async function requireBudgetJobLocal({client,provider,jobId,env,deadline,voucherDigest}){
 local(provider,env);
 const {rows:[row]}=await client.query("SELECT r.budget_id,r.usage_day::text,r.reward_wei::text,r.maximum_gas_wei::text,r.deadline::text,r.voucher_digest,b.budget,b.signature,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text AS job_reward,j.status FROM nevo_robinhood.standard_budget_reservations r JOIN nevo_robinhood.standard_budgets b USING(budget_id) JOIN nevo_robinhood.jobs j ON j.id=r.job_id WHERE r.job_id=$1 FOR UPDATE OF b,r",[jobId]);
 if(!row)throw Error("Budget reservation required");
 const {rows:[rev]}=await client.query("SELECT budget_id FROM nevo_robinhood.standard_budget_revocations WHERE budget_id=$1",[row.budget_id]);
 if(rev)throw Error("Budget revoked");
 const b=row.budget,{head,observed}=await observe({client,provider,b,env});
 if(row.status!=="pending"||row.job_reward!==row.reward_wei||Number(row.deadline)!==deadline||row.voucher_digest!==voucherDigest||BigInt(row.reward_wei)>observed.vaultBalanceWei||BigInt(row.maximum_gas_wei)>observed.gasWalletBalanceWei)throw Error("Budget reservation changed");
 const reservation={budgetId:row.budget_id,jobId,payer:row.payer_agent,worker:row.worker_agent,day:Number(row.usage_day),rewardWei:row.reward_wei,maximumGasWei:row.maximum_gas_wei,deadline:Number(row.deadline),voucherDigest:row.voucher_digest};
 return {consent:deriveBudgetJobConsent({budget:b,signature:row.signature,reservation,now:head.timestamp}),signature:row.signature,budgetProof:{budget:b,reservation}};
}
