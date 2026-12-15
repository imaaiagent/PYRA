import {robinhoodVaultAddress,robinhoodRpcUrl} from "./robinhood-runtime.mjs";
import {researchPaymentEnabled,validateResearchApproval,validateResearchGas,RESEARCH_PAYMENT_TYPES} from "./research-settlement-pilot.mjs";
import {recheckPayableEvidence,assertCurrentPaymentOperator} from "./settlement-evidence.mjs";
import {assertPayableTask} from "./token-research-pilot.mjs";
import {validateReportApproval,validateWalletReportGas} from "./wallet-report-pilot.mjs";
import {preparePayment,reconcilePayment} from "./payment.mjs";
import {Transaction,Contract,verifyMessage,getAddress,Interface} from "ethers";
import {approvalMessage} from "./job-api.mjs";
import {revalidateSettlement,checkSignedGas} from "./settlement-execution.mjs";
import {assertNoUnresolvedLocalOperator} from "./native-settlement-stage.mjs";
export function validateStoredPayment(p){
 const tx=Transaction.from(p.signed_transaction);
 const abi=new Interface(["function pay(uint256,uint256,uint256)"]);
 const expected=abi.encodeFunctionData("pay",[p.payer_agent,p.worker_agent,p.reward_wei]);
 if(tx.hash!==p.tx_hash||tx.chainId!==4663n||tx.to?.toLowerCase()!==robinhoodVaultAddress().toLowerCase()||tx.from?.toLowerCase()!==p.operator_address.toLowerCase()||BigInt(tx.nonce)!==BigInt(p.nonce)||tx.value!==0n||tx.data!==expected)throw Error("Invalid stored payment");
 return tx;
}
export async function stagePayment(pool,provider,signer,jobId,{delegated=false,env=process.env}={}){
 if(env.SETTLEMENT_PAUSED==="true")throw Error("Settlement paused");
 if(env.ROBINHOOD_SETTLEMENT_RELEASE!=="true")throw Error("Robinhood settlement release disabled");
 const operator=(await signer.getAddress()).toLowerCase();
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",[operator]);
 await assertNoUnresolvedLocalOperator(c,operator);
 const {rows:[job]}=await c.query("SELECT * FROM nevo_robinhood.jobs WHERE id=$1 AND status='approved' FOR UPDATE",[jobId]);
 if(!job||!job.approved_at)throw Error("Persisted owner approval required");
 const research=RESEARCH_PAYMENT_TYPES.includes(job.task?.type);
 if(research&&researchPaymentEnabled(job,env)){if(delegated)throw Error("Manual research settlement required");}else assertPayableTask(job);
 const vault=new Contract(robinhoodVaultAddress(),["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const agent=await vault.agents(job.payer_agent);
 let authorization=null;
 if(delegated){authorization=await revalidateSettlement({client:c,provider,job,operator,env});}
 else if(!job.approval_signature||getAddress(verifyMessage(approvalMessage(job,env),job.approval_signature))!==getAddress(agent.owner))throw Error("Invalid persisted approval");
 assertCurrentPaymentOperator(agent,operator);
 if(research)await validateResearchApproval({client:c,job,provider,vault,signature:job.approval_signature,env});
 if(!delegated&&job.task?.type==="chain_snapshot")await recheckPayableEvidence({client:c,provider,job});
 const report=job.task?.type==="wallet_balance_report";
 if(report){if(delegated)throw Error("Manual report approval required");const a=await validateReportApproval({job,provider,vault,signature:job.approval_signature,env,requirePayment:true});if(getAddress(a.payer.operator)!==getAddress(operator))throw Error("Report operator mismatch");}
 const {rows:[existing]}=await c.query("SELECT job_id,tx_hash,status FROM nevo_robinhood.payment_intents WHERE job_id=$1",[jobId]);
 if(existing){await c.query("COMMIT");return existing;}
 const {rows:[last]}=await c.query("SELECT max(nonce) AS nonce FROM (SELECT nonce FROM nevo_robinhood.payment_intents WHERE chain_id=4663 AND operator_address=$1 UNION ALL SELECT nonce FROM nevo_robinhood.local_settlement_attempts WHERE operator_address=$1 AND state IN ('confirmed','failed')) AS used_nonces",[operator]);
 const pending=await provider.getTransactionCount(operator,"pending");
 const nonce=Math.max(pending,last.nonce===null?0:Number(last.nonce)+1);
 if(authorization?.native){const latest=await provider.getTransactionCount(operator,"latest");if(!Number.isSafeInteger(latest)||latest!==pending||nonce!==latest)throw Error("Native operator nonce unresolved");}
 const p=await preparePayment({provider,signer,from:BigInt(job.payer_agent),to:BigInt(job.worker_agent),amount:BigInt(job.reward_wei),nonce});
 if(authorization){const tx=validateStoredPayment({signed_transaction:p.raw,tx_hash:p.hash,operator_address:operator,nonce,payer_agent:job.payer_agent,worker_agent:job.worker_agent,reward_wei:job.reward_wei});checkSignedGas(tx,authorization.policy,authorization.balance);if(authorization.native&&authorization.policy.validUntil<=Math.floor(Date.now()/1000))throw Error("Consent expired during preparation");}
 if(research)await validateResearchGas({provider,operator,tx:Transaction.from(p.raw),env});
 if(report)await validateWalletReportGas({provider,operator,tx:Transaction.from(p.raw),env});
 await c.query("INSERT INTO nevo_robinhood.payment_intents(job_id,chain_id,operator_address,nonce,tx_hash,signed_transaction,status) VALUES($1,4663,$2,$3,$4,$5,'signed')",[jobId,operator,nonce,p.hash,p.raw]);
 await c.query("COMMIT");
 return {job_id:jobId,tx_hash:p.hash,status:"signed"};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function recoverPayment(pool,provider,jobId,{broadcast=false,delegated=false,env=process.env,vault:injectedVault}={}){
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[p]}=await c.query("SELECT p.*,j.payer_agent,j.worker_agent,j.reward_wei,(j.approval_signature IS NULL AND EXISTS(SELECT 1 FROM nevo_robinhood.native_job_evidence n WHERE n.job_id=j.id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals e WHERE e.job_id=j.id)) AS native_autonomous FROM nevo_robinhood.payment_intents p JOIN nevo_robinhood.jobs j ON j.id=p.job_id WHERE p.job_id=$1 FOR UPDATE OF p,j",[jobId]);
 if(!p)throw Error("Payment not found");
 if(["confirmed","failed"].includes(p.status)){await c.query("COMMIT");return p.status;}
 validateStoredPayment(p);
 let {status}=await reconcilePayment(provider,{hash:p.tx_hash,from:p.payer_agent,to:p.worker_agent,amount:p.reward_wei});
 if(status==="uncertain"&&broadcast){
 if(env.SETTLEMENT_PAUSED==="true"||env.ROBINHOOD_SETTLEMENT_RELEASE!=="true")throw Error("Settlement paused or release disabled");
 await assertNoUnresolvedLocalOperator(c,p.operator_address);
 const latestNonce=await provider.getTransactionCount(p.operator_address,"latest"),reservedNonce=Number(p.nonce);
 if(!Number.isSafeInteger(latestNonce)||latestNonce<0||!Number.isSafeInteger(reservedNonce)||reservedNonce<0)throw Error("Invalid operator nonce");
 if(latestNonce>reservedNonce)throw Error("Operator nonce consumed; reconcile before retrying");
 const {rows:[job]}=await c.query("SELECT * FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
 if(!job||job.status!=="approved")throw Error("Approved job required");
 const research=RESEARCH_PAYMENT_TYPES.includes(job.task?.type);
 if(research&&researchPaymentEnabled(job,env)){if(delegated)throw Error("Manual research settlement required");}else assertPayableTask(job);
 let nativeAuth=null;
 if(delegated){const a=await revalidateSettlement({client:c,provider,job,operator:p.operator_address,env});checkSignedGas(Transaction.from(p.signed_transaction),a.policy,a.balance);if(a.native)nativeAuth=a;}
 else {
  if(!job.approval_signature)throw Error("Manual approval required");
  const vault=injectedVault??new Contract(robinhoodVaultAddress(),["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
  const agent=await vault.agents(job.payer_agent);
  assertCurrentPaymentOperator(agent,p.operator_address);
  if(getAddress(verifyMessage(approvalMessage(job,env),job.approval_signature))!==getAddress(agent.owner))throw Error("Invalid persisted approval");
  if(research){await validateResearchApproval({client:c,job,provider,vault,signature:job.approval_signature,env});await validateResearchGas({provider,operator:p.operator_address,tx:Transaction.from(p.signed_transaction),env});}
  if(job.task.type==="chain_snapshot")await recheckPayableEvidence({client:c,provider,job});
 }
 if(job.task?.type==="wallet_balance_report"){
  if(delegated)throw Error("Manual report approval required");
  const vault=injectedVault??new Contract(robinhoodVaultAddress(),["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
  const a=await validateReportApproval({job,provider,vault,signature:job.approval_signature,env,requirePayment:true});
  if(getAddress(a.payer.operator)!==getAddress(p.operator_address))throw Error("Report operator mismatch");
  await validateWalletReportGas({provider,operator:p.operator_address,tx:Transaction.from(p.signed_transaction),env});
 }
 if(nativeAuth){
  const known=await provider.getTransaction(p.tx_hash);
  if(known){status="submitted";}else{
   const pending=await provider.getTransactionCount(p.operator_address,"pending");
   if(latestNonce!==reservedNonce||pending!==reservedNonce||nativeAuth.policy.validUntil<=Math.floor(Date.now()/1000))throw Error("Native nonce unresolved or consent expired");
   try{await provider.broadcastTransaction(p.signed_transaction);status="submitted";}catch{status="uncertain";}
  }
 }else{try{await provider.broadcastTransaction(p.signed_transaction);status="submitted";}catch{status="uncertain";}}
 }
 if(status==="confirmed"||status==="failed"){
 const receipt=await provider.getTransactionReceipt(p.tx_hash);
 if(!receipt||await receipt.confirmations()<(p.native_autonomous?12:3))status="uncertain";
 }
 await c.query("UPDATE nevo_robinhood.payment_intents SET status=$1 WHERE job_id=$2",[status,jobId]);
 if(status==="confirmed")await c.query("UPDATE nevo_robinhood.jobs SET status='completed' WHERE id=$1 AND status='approved'",[jobId]);
 await c.query("COMMIT");return status;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
