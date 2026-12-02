import {preparePayment,reconcilePayment} from "./payment.mjs";
import {Transaction,Contract,verifyMessage,getAddress} from "ethers";
import {approvalMessage} from "./job-api.mjs";
export async function stagePayment(pool,provider,signer,jobId){
 const operator=(await signer.getAddress()).toLowerCase();
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",[operator]);
 const {rows:[job]}=await c.query("SELECT * FROM nevo_engine.jobs WHERE id=$1 AND status='approved' FOR UPDATE",[jobId]);
 if(!job||!job.approval_signature||!job.approved_at)throw Error("Persisted owner approval required");
 const vault=new Contract("0xD22c2F4A5cc681397A37aA29Fb8Ad0Ce23B661dD",["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const agent=await vault.agents(job.payer_agent);
 if(getAddress(verifyMessage(approvalMessage(job),job.approval_signature))!==getAddress(agent.owner))throw Error("Invalid persisted approval");
 const {rows:[existing]}=await c.query("SELECT job_id,tx_hash,status FROM nevo_engine.payment_intents WHERE job_id=$1",[jobId]);
 if(existing){await c.query("COMMIT");return existing;}
 const {rows:[last]}=await c.query("SELECT max(nonce) AS nonce FROM nevo_engine.payment_intents WHERE chain_id=99901 AND operator_address=$1",[operator]);
 const pending=await provider.getTransactionCount(operator,"pending");
 const nonce=Math.max(pending,last.nonce===null?0:Number(last.nonce)+1);
 const p=await preparePayment({provider,signer,from:BigInt(job.payer_agent),to:BigInt(job.worker_agent),amount:BigInt(job.reward_wei),nonce});
 await c.query("INSERT INTO nevo_engine.payment_intents(job_id,chain_id,operator_address,nonce,tx_hash,signed_transaction,status) VALUES($1,99901,$2,$3,$4,$5,'signed')",[jobId,operator,nonce,p.hash,p.raw]);
 await c.query("COMMIT");
 return {job_id:jobId,tx_hash:p.hash,status:"signed"};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function recoverPayment(pool,provider,jobId,{broadcast=false}={}){
 if((await provider.getNetwork()).chainId!==99901n)throw Error("Wrong chain");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 const {rows:[p]}=await c.query("SELECT p.*,j.payer_agent,j.worker_agent,j.reward_wei FROM nevo_engine.payment_intents p JOIN nevo_engine.jobs j ON j.id=p.job_id WHERE p.job_id=$1 FOR UPDATE OF p,j",[jobId]);
 if(!p)throw Error("Payment not found");
 if(["confirmed","failed"].includes(p.status)){await c.query("COMMIT");return p.status;}
 if(!p.signed_transaction||Transaction.from(p.signed_transaction).hash!==p.tx_hash)throw Error("Invalid stored transaction");
 let {status}=await reconcilePayment(provider,{hash:p.tx_hash,from:p.payer_agent,to:p.worker_agent,amount:p.reward_wei});
 if(status==="uncertain"&&broadcast){
 try{await provider.broadcastTransaction(p.signed_transaction);status="submitted";}catch{status="uncertain";}
 }
 if(status==="confirmed"||status==="failed"){
 const receipt=await provider.getTransactionReceipt(p.tx_hash);
 if(!receipt||await receipt.confirmations()<3)status="uncertain";
 }
 await c.query("UPDATE nevo_engine.payment_intents SET status=$1 WHERE job_id=$2",[status,jobId]);
 if(status==="confirmed")await c.query("UPDATE nevo_engine.jobs SET status='completed' WHERE id=$1 AND status='approved'",[jobId]);
 await c.query("COMMIT");return status;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
