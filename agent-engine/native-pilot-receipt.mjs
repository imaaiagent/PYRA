// Read-only evidence for an exact pilot. No signer or raw signed transaction is loaded.
export async function readNativePilotReceipt({pool,provider,reconcile,env}){
 const jobId=env.NATIVE_AUTONOMOUS_TEST_JOB_ID,agentId=env.NATIVE_AUTONOMOUS_PAYER_AGENT_ID;
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(jobId||"")||!(/^[1-9][0-9]{0,77}$/).test(agentId||""))return {status:"invalid_target"};
 const {rows:[row]}=await pool.query("SELECT j.id,j.status AS job_status,j.payer_agent::text,j.worker_agent::text,j.reward_wei::text,p.status AS payment_status,p.tx_hash,p.nonce FROM nevo_robinhood.jobs j LEFT JOIN nevo_robinhood.payment_intents p ON p.job_id=j.id WHERE j.id=$1 AND j.payer_agent=$2",[jobId,agentId]);
 if(!row||row.id!==jobId||row.payer_agent!==agentId)return {status:"target_unavailable",jobId};
 const out={jobId,payerAgent:agentId,workerAgent:row.worker_agent,rewardWei:row.reward_wei,jobStatus:row.job_status,paymentStatus:row.payment_status??null};
 if(!row.tx_hash)return {...out,status:"no_persisted_payment"};
 if(!/^0x[0-9a-f]{64}$/i.test(row.tx_hash))return {...out,status:"invalid_hash"};
 const receipt=await provider.getTransactionReceipt(row.tx_hash);
 if(!receipt)return {...out,status:"receipt_unavailable",txHash:row.tx_hash,nonce:String(row.nonce)};
 const confirmations=await receipt.confirmations();
 const proof=await reconcile(provider,{hash:row.tx_hash,from:agentId,to:row.worker_agent,amount:row.reward_wei});
 const status=confirmations>=12&&receipt.status===1&&proof.status==="confirmed"&&proof.block===receipt.blockNumber?"receipt_verified":confirmations>=12&&receipt.status===0&&proof.status==="failed"?"receipt_failed":"receipt_unconfirmed";
 return {...out,status,txHash:row.tx_hash,nonce:String(row.nonce),block:receipt.blockNumber,confirmations,receiptStatus:receipt.status,feeWei:typeof receipt.fee==="bigint"?String(receipt.fee):null};
}
