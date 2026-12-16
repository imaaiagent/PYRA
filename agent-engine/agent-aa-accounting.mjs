import {Interface,getAddress,id,TypedDataEncoder} from "ethers";
import {reconcileAgentOperation,packSelfFundedOperation} from "./agent-aa-bundler.mjs";
const addr=x=>getAddress(x).toLowerCase();
const abi=new Interface(["function executeSession(uint256 epoch,(bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline) v,bytes proof)"]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function expectedAgentReceipt({job,intent,attempt}){
 const t=intent.typed,m=t?.message,op=attempt.operation,p=packSelfFundedOperation(op);
 if(!m||!job.result||job.result.paymentAuthorized!==false||"0x"+job.result.digest!==m.evidenceDigest||job.id!==intent.job_id||job.id!==attempt.job_id||m.jobId!==id("VERION_JOB_V1:"+job.id)||String(job.payer_agent)!==m.payer||String(job.worker_agent)!==m.worker||String(job.reward_wei)!==m.reward||String(intent.payer_agent)!==m.payer||String(intent.worker_agent)!==m.worker||String(intent.reward_wei)!==m.reward||t.domain.name!=="VERION Settlement Router"||t.domain.version!=="1"||Number(t.domain.chainId)!==4663||addr(t.domain.verifyingContract)!==addr(intent.router_address)||TypedDataEncoder.hash(t.domain,t.types,m)!==intent.voucher_digest||addr(op.sender)!==addr(attempt.sender)||String(p.nonce)!==String(attempt.nonce))throw Error("Stored receipt binding mismatch");
 const d=abi.parseTransaction({data:p.callData});
 if(!d||d.name!=="executeSession"||abi.encodeFunctionData("executeSession",[d.args[0],m,intent.signature]).toLowerCase()!==p.callData)throw Error("Stored calldata mismatch");
 const cap=(BigInt(op.callGasLimit)+BigInt(op.verificationGasLimit)+BigInt(op.preVerificationGas))*BigInt(op.maxFeePerGas);
 if(cap!==BigInt(attempt.maximum_gas_wei)||cap<=0n)throw Error("Stored cap mismatch");
 return {userOpHash:attempt.user_op_hash,sender:attempt.sender,nonce:op.nonce,maximumGasWei:String(cap),jobId:m.jobId,payer:m.payer,worker:m.worker,rewardWei:m.reward,evidenceDigest:m.evidenceDigest,epoch:m.epoch,voucherDigest:intent.voucher_digest};
}
// Canonical reconciliation only. No transport, signature creation or broadcast.
export async function reconcileStoredAgentOperation({pool,provider,bundler,jobId,accountCodeHash,entryPointCodeHash,vaultCodeHash}){
 if(!uuid.test(jobId))throw Error("Exact job required");
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
  const {rows:[job]}=await c.query("SELECT id,status,payer_agent::text,worker_agent::text,reward_wei::text,result FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
  const {rows:[intent]}=await c.query("SELECT * FROM nevo_robinhood.router_intents WHERE job_id=$1 FOR UPDATE",[jobId]);
  const {rows:[attempt]}=await c.query("SELECT * FROM nevo_robinhood.agent_aa_attempts WHERE job_id=$1",[jobId]);
  if(!job||!intent||!attempt)throw Error("Stored attempt required");
  const expected=expectedAgentReceipt({job,intent,attempt});
  const {rows:[outcome]}=await c.query("SELECT * FROM nevo_robinhood.agent_aa_outcomes WHERE job_id=$1",[jobId]);
  if(outcome){
   if(outcome.user_op_hash!==expected.userOpHash||outcome.status==="confirmed"&&(job.status!=="completed"||intent.status!=="confirmed"||intent.tx_hash!==outcome.tx_hash||intent.aa_user_op_hash!==outcome.user_op_hash)||outcome.status==="execution_failed"&&(job.status!=="pending"||intent.status!=="reserved"))throw Error("Stored outcome mismatch");
   await c.query("COMMIT");return {jobId,status:outcome.status,paymentConfirmed:outcome.status==="confirmed",actualGasCostWei:String(outcome.actual_gas_wei),txHash:outcome.tx_hash};
  }
  if(job.status!=="pending"||intent.status!=="reserved")throw Error("Pending intent required");
  const result=await reconcileAgentOperation({provider,bundler,operation:attempt.operation,expected,router:intent.router_address,vault:intent.vault_address,routerCodeHash:intent.router_code_hash,accountCodeHash,entryPointCodeHash,vaultCodeHash});
  if(result.status==="pending"){await c.query("COMMIT");return {jobId,...result};}
  if(!["confirmed","execution_failed"].includes(result.status)||(result.status==="confirmed")!==result.paymentConfirmed)throw Error("Unexpected outcome");
  await c.query("INSERT INTO nevo_robinhood.agent_aa_outcomes(job_id,user_op_hash,tx_hash,block_number,block_hash,status,actual_gas_wei) VALUES($1,$2,$3,$4,$5,$6,$7)",[jobId,expected.userOpHash,result.txHash,result.blockNumber,result.blockHash,result.status,result.actualGasCostWei]);
  if(result.paymentConfirmed){
   // The reviewed opt-in migration validates the exact AA outcome and retains direct-relay uniqueness.
   const i=await c.query("UPDATE nevo_robinhood.router_intents SET status='confirmed',tx_hash=$2,confirmed_block=$3,gas_bounty_wei=0,aa_user_op_hash=$4 WHERE job_id=$1 AND status='reserved'",[jobId,result.txHash,result.blockNumber,expected.userOpHash]);
   const j=await c.query("UPDATE nevo_robinhood.jobs SET status='completed',approved_at=now() WHERE id=$1 AND status='pending'",[jobId]);
   if(i.rowCount!==1||j.rowCount!==1)throw Error("Accounting transition failed");
  }
  await c.query("COMMIT");return {jobId,...result};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
