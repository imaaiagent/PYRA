import {Transaction,Wallet,getAddress,keccak256} from "ethers";
import {reviewPrivySigningEnvelope,reviewPrivySignedFixture} from "./standard-privy-production-signing.mjs";
const base={paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false};
const addr=x=>getAddress(x).toLowerCase();
// CI-only integration stage: no remote transport, broadcast or raw output.
// Commit the attempt before the ephemeral signer is invoked. A missing
// response leaves the attempt reserved and requires reconciliation.
export async function stagePrivySigningFixture({pool,provider,signing,fixtureSigner}){
 const env=signing?.env??{};
 const url=process.env.ROUTER_LOCAL_TEST_DATABASE_URL;
 if(process.env.GITHUB_ACTIONS!=="true"||env.STANDARD_PRIVY_STAGE_FIXTURE_ENABLED!=="true"||
 !url||pool?.options?.connectionString!==url||new URL(url).hostname!=="127.0.0.1"||
 new URL(url).pathname!=="/verion_router_ci"||provider?._getConnection?.().url!=="http://127.0.0.1:18545"||
 !(fixtureSigner instanceof Wallet)||fixtureSigner.provider!==provider)return {...base,status:"disabled"};
 const reviewed=reviewPrivySigningEnvelope(signing),tx=Transaction.from(signing.unsigned),j=signing.journal,jobId=j.job_id,head=signing.candidate.head;
 if(addr(fixtureSigner.address)!==addr(j.consent.gasWallet)||(await provider.getNetwork()).chainId!==4663n||
 (await provider.getBlock(head.number))?.hash!==head.hash||
 (await provider.getTransactionCount(fixtureSigner.address,"pending"))!==tx.nonce)throw Error("Fixture identity or nonce mismatch");
 const client=await pool.connect();
 try{
 await client.query("BEGIN");
 await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
 await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[jobId]);
 if(!r||r.proof_digest!==reviewed.proofDigest||r.voucher_digest!==signing.candidate.typed.digest||String(r.deadline)!==String(signing.candidate.typed.message.deadline))throw Error("Fixture reservation mismatch");
 const {rows:[existing]}=await client.query("SELECT a.envelope_digest,h.tx_hash FROM nevo_robinhood.privy_execution_attempts a LEFT JOIN nevo_robinhood.privy_execution_hashes h USING(job_id) WHERE a.job_id=$1",[jobId]);
 if(existing){await client.query("COMMIT");return {...base,status:"fixture_attempt_exists",jobId};}
 const current=await provider.getBlock("latest");
 if(!current?.hash||current.timestamp<head.timestamp||current.timestamp>=Number(r.deadline)||current.timestamp-head.timestamp>15||
 (await provider.getBlock(head.number))?.hash!==head.hash||
 (await provider.getTransactionCount(fixtureSigner.address,"pending"))!==tx.nonce)throw Error("Fixture signing observation stale");
 await client.query("INSERT INTO nevo_robinhood.privy_execution_attempts(job_id,proof_digest,gas_wallet,nonce,envelope_digest,maximum_fee_wei,prepared_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[jobId,reviewed.proofDigest,addr(fixtureSigner.address),tx.nonce,keccak256(signing.unsigned),reviewed.maximumGasWei,current.timestamp]);
 await client.query("COMMIT");
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
 // No second signer call after an ambiguous response or persistence failure.
 try{
 const raw=await fixtureSigner.signTransaction(tx);
 const verified=reviewPrivySignedFixture(signing,raw),hash=Transaction.from(raw).hash;
 const saved=await pool.query("INSERT INTO nevo_robinhood.privy_execution_hashes(job_id,tx_hash) VALUES($1,$2)",[jobId,hash]);
 if(saved.rowCount!==1)throw Error("Fixture hash not persisted");
 return {...base,status:"fixture_hash_persisted",jobId,txHash:hash,signatureVerified:verified.signatureVerified};
 }catch{return {...base,status:"fixture_signature_unresolved",jobId};}
}
