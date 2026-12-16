import {getAddress} from "ethers";
import {readSettlementIdentity} from "./standard-settlement-identity.mjs";
import {reviewPinnedPrivySignedEnvelope} from "./standard-privy-production-signing.mjs";
const addr=x=>getAddress(x).toLowerCase();
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_CONSENT_UI_ENABLED","STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED"];
const base={paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false};
// Private reconciliation operation, never a public endpoint. Accept an
// already obtained response only; no signer, RPC submission or raw storage.
// Even an expired signed envelope can be identified for audit, not release.
export async function recordPinnedPrivyHash({pool,provider,env=process.env,raw}){
 if(env.STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED!=="true"||env.STANDARD_PRIVY_HASH_RECONCILIATION_ACK!=="hash-only-v1"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true")||!hash(env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST)||!env.STANDARD_PRIVY_TEST_JOB_ID||!env.STANDARD_PRIVY_TEST_AGENT_ID)return {...base,status:"disabled"};
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong reconciliation chain");
 const jobId=env.STANDARD_PRIVY_TEST_JOB_ID,c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[attempt]}=await c.query("SELECT * FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1",[jobId]);
 const {rows:[reservation]}=await c.query("SELECT * FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[jobId]);
 if(!attempt||!reservation||attempt.proof_digest!==env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST)throw Error("No matching immutable attempt");
 const {rows:[journal]}=await c.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 AND proof_digest=$2",[jobId,attempt.proof_digest]);
 if(!journal||String(journal.payer_agent)!==env.STANDARD_PRIVY_TEST_AGENT_ID)throw Error("Consent unavailable");
 const binding=await readSettlementIdentity({client:c,agentId:String(journal.payer_agent)});
 if(binding?.provider!=="privy"||binding.owner!==addr(env.ROUTER_TEST_OWNER)||binding.walletId!==env.STANDARD_PRIVY_TEST_WALLET_ID||binding.appId!==env.STANDARD_PRIVY_APP_ID||binding.policyId!==env.STANDARD_PRIVY_TEST_POLICY_ID)throw Error("Binding mismatch");
 const block=await provider.getBlock(Number(journal.reviewed_block));
 if(block?.hash!==journal.reviewed_block_hash||block.timestamp!==Number(journal.reviewed_at))throw Error("Consent block changed");
 const checked=reviewPinnedPrivySignedEnvelope({binding,journal,reservation,attempt,raw});
 const {rows:[existing]}=await c.query("SELECT tx_hash FROM nevo_robinhood.privy_execution_hashes WHERE job_id=$1",[jobId]);
 if(existing&&existing.tx_hash!==checked.txHash)throw Error("Conflicting transaction hash");
 if(!existing){const inserted=await c.query("INSERT INTO nevo_robinhood.privy_execution_hashes(job_id,tx_hash) VALUES($1,$2)",[jobId,checked.txHash]);if(inserted.rowCount!==1)throw Error("Hash not persisted");}
 await c.query("COMMIT");
 return {...base,status:existing?"pinned_hash_already_recorded":"pinned_hash_recorded",jobId,txHash:checked.txHash,signatureVerified:true};
 }catch{await c.query("ROLLBACK").catch(()=>{});return {...base,status:"hash_reconciliation_blocked",jobId};}finally{c.release();}
}
