import {Transaction,Interface,keccak256,getAddress} from "ethers";
import {ROUTER_ABI,routerTypedData} from "./router-settlement.mjs";
import {readSettlementIdentity} from "./standard-settlement-identity.mjs";
import {inspectPrivySettlementReceipt} from "./standard-privy-receipt-review.mjs";
const abi=new Interface(ROUTER_ABI);
const base={paymentAuthorized:false,broadcast:false,executionReady:false,accountingUpdated:false,retryAllowed:false};
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const addr=x=>getAddress(x).toLowerCase();
// Recover the exact unsigned envelope from a PUBLIC chain transaction,
// checked against the immutable journal digest. No signed bytes are stored
// or returned. Missing hash or unavailable receipt never permits retry.
export async function reviewJournaledPrivyReceipt({pool,provider,env=process.env}){
 if(env.STANDARD_PRIVY_JOURNAL_RECOVERY_ENABLED!=="true"||env.STANDARD_PRIVY_RECEIPT_REVIEW_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true")||!uuid.test(env.STANDARD_PRIVY_TEST_JOB_ID||""))return {...base,status:"disabled"};
 const jobId=env.STANDARD_PRIVY_TEST_JOB_ID;
 const client=await pool.connect();
 try{
 await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 await client.query("SET LOCAL statement_timeout='5000ms'");
 const {rows:[a]}=await client.query("SELECT a.*,h.tx_hash FROM nevo_robinhood.privy_execution_attempts a LEFT JOIN nevo_robinhood.privy_execution_hashes h USING(job_id) WHERE a.job_id=$1",[jobId]);
 const {rows:[reservation]}=await client.query("SELECT * FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[jobId]);
 if(!a){await client.query("COMMIT");return {...base,status:reservation?"voucher_reserved_unresolved":"no_attempt",jobId};}
 if(!reservation||reservation.proof_digest!==a.proof_digest||BigInt(a.maximum_fee_wei)>BigInt(reservation.maximum_fee_wei)||Number(a.prepared_at)<Number(reservation.reserved_at)||Number(a.prepared_at)>=Number(reservation.deadline))throw Error("Voucher reservation mismatch");
 const {rows:[journal]}=await client.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 AND proof_digest=$2",[jobId,a.proof_digest]);
 if(!journal||String(journal.payer_agent)!==env.STANDARD_PRIVY_TEST_AGENT_ID||journal.proof_digest!==a.proof_digest||a.gas_wallet!==addr(journal.consent.gasWallet)||BigInt(a.maximum_fee_wei)>BigInt(journal.consent.maxGasWei))throw Error("Journal mismatch");
 const binding=await readSettlementIdentity({client,agentId:String(journal.payer_agent)});
 if(binding?.provider!=="privy"||binding.policyDigest!==journal.policy_digest||binding.walletDigest!==journal.wallet_digest||binding.owner!==addr(env.ROUTER_TEST_OWNER))throw Error("Identity mismatch");
 await client.query("COMMIT");
 if(!a.tx_hash)return {...base,status:"hash_unresolved",jobId};
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const tx=await provider.getTransaction(a.tx_hash);
 if(!tx)return {...base,status:"receipt_unresolved",jobId,txHash:a.tx_hash};
 if(tx.hash!==a.tx_hash||addr(tx.from)!==a.gas_wallet||tx.chainId!==4663n||tx.type!==2||String(tx.nonce)!==String(a.nonce)||tx.value!==0n||addr(tx.to)!==addr(journal.consent.router)||tx.accessList?.length!==0)throw Error("Transaction mismatch");
 const unsigned=Transaction.from({type:2,chainId:tx.chainId,to:tx.to,value:tx.value,nonce:tx.nonce,gasLimit:tx.gasLimit,maxFeePerGas:tx.maxFeePerGas,maxPriorityFeePerGas:tx.maxPriorityFeePerGas,data:tx.data,accessList:tx.accessList}).unsignedSerialized;
 if(keccak256(unsigned)!==a.envelope_digest||tx.gasLimit*tx.maxFeePerGas!==BigInt(a.maximum_fee_wei))throw Error("Envelope digest mismatch");
 const [voucher,verifierSignature]=abi.decodeFunctionData("settle",tx.data),deadline=Number(voucher.deadline);
 const typed=routerTypedData({routerAddress:journal.consent.router,job:{id:jobId,payer_agent:journal.consent.payer,worker_agent:journal.consent.worker,reward_wei:journal.consent.rewardWei,result_digest:journal.evidence_digest.slice(2)},epoch:String(journal.epoch),deadline});
 if(typed.digest!==reservation.voucher_digest||deadline!==Number(reservation.deadline))throw Error("Reserved voucher digest mismatch");
 const attempt={jobId,proofDigest:a.proof_digest,preparedAt:Number(a.prepared_at),deadline,voucherDigest:typed.digest,verifierSignature,unsigned,txHash:a.tx_hash};
 return await inspectPrivySettlementReceipt({provider,binding,journal,attempt,env});
 }catch{await client.query("ROLLBACK").catch(()=>{});return {...base,status:"journal_recovery_blocked",jobId};}finally{client.release();}
}
