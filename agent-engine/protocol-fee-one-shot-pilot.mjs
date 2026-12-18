import {versionedWorkerGate,assertVersionedSchemaActive,assertVersionedNoAttempt} from "./protocol-fee-versioned-live-gate.mjs";
import {assertRuntimeQuorum} from "./protocol-fee-runtime-quorum.mjs";
import {generationWorkerGate,assertGenerationSchemaReady} from "./protocol-fee-generation-live-scope.mjs";
import {readFileSync} from "node:fs";
import {createPublicKey} from "node:crypto";
import {Contract,Transaction,Interface,getAddress,keccak256,verifyMessage} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {reviewLockedFeeCandidate} from "./protocol-fee-live-review.mjs";
import {prepareFeeTransportRequest,verifyFeeTransportResponse} from "./protocol-fee-live-transport.mjs";
import {probeFeeWalletIdentity} from "./protocol-fee-wallet-binding.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
import {ROUTER_ABI} from "./router-settlement.mjs";
const target=JSON.parse(readFileSync(new URL("./protocol-fee-pilot-target.json",import.meta.url)));
const addr=x=>getAddress(x).toLowerCase(),deny=()=>Error("One-shot fee pilot blocked");
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x);
const closed={executionReady:false,collectionEnabled:false,retryAllowed:false,providerEnforcementVerified:false,mainnetFeeBoundVerified:false};
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","NATIVE_SETTLEMENT_RESERVATION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_LIVE_BROADCAST_ENABLED","STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED","STANDARD_PRIVY_COORDINATED_PILOT_ENABLED","STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED","STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED","STANDARD_PRIVY_HANDOFF_ENABLED","VERION_PROTOCOL_FEE_BROADCAST_ENABLED","VERION_PROTOCOL_FEE_SYNTHETIC_PROBE_ENABLED","VERION_PROTOCOL_FEE_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ATOMIC_IDENTITY_RESERVATION_ENABLED","VERION_PROTOCOL_FEE_ACCOUNTING_ENABLED","VERION_PROTOCOL_FEE_WALLET_JOURNAL_ENABLED"];
// Explicit live release proof is distinct from identity review, synthetic tests
// and job consent. Owner signs exact voucher and caps, not a generic permission.
export function feePilotReleaseMessage(a){
 if(!a||a.jobId!==target.jobId||a.chainId!==4663||addr(a.wallet)!==addr(target.feeWalletAddress)||a.rewardWei!==target.rewardWei||a.feeWei!==target.feeWei||!hash(a.proofDigest)||!hash(a.voucherDigest)||!uint(a.maxGasWei)||!uint(a.maxTotalWei)||BigInt(a.maxTotalWei)!==BigInt(a.rewardWei)+BigInt(a.feeWei)+BigInt(a.maxGasWei)||!Number.isSafeInteger(a.nonce)||a.nonce<0||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=0)throw deny();
 return ["VERION one-shot live fee settlement release v1","Chain: 4663","Job: "+a.jobId,"Payer agent: "+target.payerAgent,"Worker agent: "+target.workerAgent,"Fee wallet: "+addr(a.wallet),"Paid route: "+addr(d.routeAddress),"Route code hash: "+d.routeCodeHash,"Treasury: "+addr(d.treasury),"Owner consent digest: "+a.proofDigest,"Verifier voucher digest: "+a.voucherDigest,"Worker reward wei: "+a.rewardWei,"Additional protocol fee wei: "+a.feeWei,"Maximum network gas wei: "+a.maxGasWei,"Maximum total wei: "+a.maxTotalWei,"Wallet nonce: "+a.nonce,"Expiry (Unix seconds): "+a.expiresAt,"Authorize signing and one broadcast for this job only. Failed transaction may consume gas. No funding, policy changes, other jobs, replacement or retry."].join("\n");
}
export function verifyFeePilotRelease({approval,owner,now,reviewed}){
 const a=approval?.terms,e=reviewed?.privateEnvelope;
 if(!a||!e||Object.keys(approval).sort().join(",")!=="signature,terms"||!Number.isSafeInteger(now)||a.expiresAt<=now||a.expiresAt-now>300||a.expiresAt>e.deadline||a.proofDigest!==reviewed.proofDigest||a.voucherDigest!==reviewed.voucherDigest||a.nonce!==e.observation.nonce||a.maxGasWei!==e.ownerGasCapWei||a.maxTotalWei!==e.ownerTotalCapWei||BigInt(reviewed.maximumNetworkFeeWei)>BigInt(a.maxGasWei)||!/^0x[0-9a-f]{130}$/i.test(approval.signature||"")||addr(verifyMessage(feePilotReleaseMessage(a),approval.signature))!==addr(owner))throw deny();
 return true;
}
// Private release candidate. NOT imported by any production startup, API or
// CLI. Never run in CI against real credentials. Deployment and live invocation
// require separate explicit approval; the current production pin lacks this file.
export async function executeOneShotFeePilot({pool,provider,verifierSignature,approval,env={},fetchImpl=globalThis.fetch,clock=Date.now,generation=1}={}){
 const versioned=Number.isSafeInteger(generation)&&generation>=3,successor=versioned||generation===2;
 const result=(status,extra={})=>({...closed,paymentAuthorized:false,broadcast:false,status,...extra});
 // Explicit opt-in release gates; a cryptographic owner approval is mandatory.
 // This branch is not deployed and has no startup or CLI invocation.
 if((!versioned&&![1,2].includes(generation))|| (versioned?!versionedWorkerGate({pool,env,role:"payment"}):successor?!generationWorkerGate({pool,env,role:"payment"}):env.VERION_PROTOCOL_FEE_ONE_SHOT_RELEASE!=="reviewed-exact-job-v1"||env.VERION_PROTOCOL_FEE_ONE_SHOT_ENABLED!=="true")||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||flags.some(k=>env[k]==="true")||env.VERION_PROTOCOL_FEE_TEST_JOB_ID!==target.jobId||!approval?.terms||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)return result("disabled");
 let c,stage="configuration",attemptDurable=false,hashDurable=false,txHash;
 try{
 if(new URL(env.ROBINHOOD_DATABASE_URL).hostname!=="postgres-f-so.railway.internal"||addr(env.VERION_PROTOCOL_FEE_WALLET_ADDRESS)!==addr(target.feeWalletAddress))throw deny();
 const owner=addr(env.ROUTER_TEST_OWNER),now=Math.floor(clock()/1000);
 // Verify the explicit owner release before any connection or signer use.
 if(!Number.isSafeInteger(now)||approval.terms.expiresAt<=now||approval.terms.expiresAt-now>300||addr(verifyMessage(feePilotReleaseMessage(approval.terms),approval.signature))!==owner)throw deny();
 const keyText=env.VERION_PROTOCOL_FEE_RUNTIME_AUTH_KEY,secret=env.VERION_PROTOCOL_FEE_RUNTIME_APP_SECRET;
 const fingerprint=k=>createPublicKey(parsePrivyAuthorizationKey(k)).export({format:"der",type:"spki"}).toString("base64");
 const fp=fingerprint(keyText);
 for(const other of [env.STANDARD_PRIVY_RUNTIME_AUTH_KEY,env.STANDARD_PRIVY_POLICY_ADMIN_AUTH_KEY])if(other&&fingerprint(other)===fp)throw deny();
 if(typeof secret!=="string"||!secret||secret===env.STANDARD_PRIVY_READONLY_APP_SECRET||secret===env.STANDARD_PRIVY_RUNTIME_APP_SECRET)throw deny();
 stage="locked_review";c=await pool.connect();await c.query("BEGIN");
 await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[job]}=await c.query("SELECT status,approval_signature FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[target.jobId]);
 if(job?.status!=="pending"||job.approval_signature!==null)throw deny();
 if(versioned)await assertVersionedSchemaActive(c,env);else if(successor)await assertGenerationSchemaReady(c,env);
 const attemptTable=versioned?"protocol_fee_versioned_attempts":successor?"protocol_fee_generation_attempts":"protocol_fee_attempts";
 const {rows:[prior]}=await c.query("SELECT job_id FROM nevo_robinhood."+attemptTable+" WHERE job_id=$1",[target.jobId]);
 if(prior){await c.query("ROLLBACK");return result("existing_attempt_manual_review");}
 const reviewed=await reviewLockedFeeCandidate({client:c,pool,provider,verifierSignature,env:{...env,VERION_PROTOCOL_FEE_LIVE_REVIEW_ENABLED:"true"},fetchImpl,generation});
 if(reviewed.status!=="live_candidate_readonly_reviewed"||!reviewed.privateEnvelope){await c.query("ROLLBACK");return result("one_shot_blocked",{stage:"locked_review",reviewStatus:reviewed.status,reviewStage:reviewed.stage??null,quoteStatus:reviewed.quoteStatus??null,quoteStage:reviewed.quoteStage??null});}
 if(!verifyFeePilotRelease({approval,owner,now:Math.floor(clock()/1000),reviewed}))throw deny();
 const e=reviewed.privateEnvelope,b=e.binding,tx=Transaction.from(e.unsigned);
 const identity=await readJournaledFeeIdentity({client:c,jobId:target.jobId});
 if(!identity||identity.binding.walletId!==b.walletId)throw deny();
 // Verify the actual dedicated P-256 signer still matches the provider quorum.
 stage="credential_review";
 const headers={Authorization:"Basic "+Buffer.from(b.appId+":"+secret).toString("base64"),"privy-app-id":b.appId,Accept:"application/json"};
 const qr=await fetchImpl("https://api.privy.io/v1/key_quorums/"+b.signerId,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!qr.ok)throw deny();
 const qtext=await qr.text();if(Buffer.byteLength(qtext)>65536)throw deny();
 const q=JSON.parse(qtext);
 assertRuntimeQuorum(q,b.signerId,fp);
 async function fresh(){
  const h=await provider.getBlock("latest"),seconds=Math.floor(clock()/1000);
  if(!h?.hash||!Number.isSafeInteger(h.timestamp)||!Number.isSafeInteger(h.number)||h.timestamp<e.observation.now||h.timestamp-e.observation.now>15||h.timestamp>=e.deadline||seconds>=approval.terms.expiresAt||h.timestamp>=approval.terms.expiresAt||(await provider.getNetwork()).chainId!==4663n||(await provider.getBlock(e.observation.block))?.hash!==e.observation.blockHash||keccak256(await provider.getCode(d.routeAddress,h.number))!==d.routeCodeHash||keccak256(await provider.getCode(d.router,h.number))!==d.routerCodeHash||await provider.getCode(b.gasWallet,h.number)!=="0x"||await provider.getTransactionCount(b.gasWallet,"latest")!==tx.nonce||await provider.getTransactionCount(b.gasWallet,"pending")!==tx.nonce||await provider.getBalance(b.gasWallet,"pending")<tx.gasLimit*tx.maxFeePerGas+tx.value||typeof h.baseFeePerGas!=="bigint"||h.baseFeePerGas+tx.maxPriorityFeePerGas>tx.maxFeePerGas)throw deny();
  const router=new Contract(d.router,ROUTER_ABI,provider),[v,sig]=new Interface(["function settleWithFee((bytes32 jobId,uint256 payer,uint256 worker,uint256 reward,bytes32 evidenceDigest,uint256 epoch,uint256 deadline),bytes) payable"]).decodeFunctionData("settleWithFee",tx.data);
  if(await router.checkVoucher(v,sig,{blockTag:h.number})!==reviewed.voucherDigest||(await provider.getBlock(h.number))?.hash!==h.hash)throw deny();
  const p=await probeFeeWalletIdentity({binding:b,legacy:identity.legacy,provider,env:{...env,VERION_PROTOCOL_FEE_WALLET_PROBE_ENABLED:"true"},fetchImpl});
  const last=await provider.getBlock("latest");
  if(p.status!=="fee_wallet_identity_observed"||p.snapshotsMatch!==true||!last?.hash||last.timestamp<h.timestamp||last.timestamp-e.observation.now>15||last.timestamp>=e.deadline||last.timestamp>=approval.terms.expiresAt||Math.floor(clock()/1000)>=approval.terms.expiresAt||(await provider.getBlock(h.number))?.hash!==h.hash||await provider.getTransactionCount(b.gasWallet,"pending")!==tx.nonce||await provider.getBalance(b.gasWallet,"pending")<tx.gasLimit*tx.maxFeePerGas+tx.value)throw deny();
 }
 await fresh();
 stage="attempt";
 if(versioned)await c.query("INSERT INTO nevo_robinhood.protocol_fee_versioned_attempts(job_id,generation,proof_digest,voucher_digest,envelope_digest,gas_wallet,nonce,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[target.jobId,generation,reviewed.proofDigest,reviewed.voucherDigest,reviewed.envelopeDigest,addr(b.gasWallet),tx.nonce,reviewed.maximumNetworkFeeWei,reviewed.feeWei,e.observation.now]);
 else if(successor)await c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_attempts(job_id,generation,proof_digest,voucher_digest,envelope_digest,gas_wallet,nonce,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,2,$2,$3,$4,$5,$6,$7,$8,$9)",[target.jobId,reviewed.proofDigest,reviewed.voucherDigest,reviewed.envelopeDigest,addr(b.gasWallet),tx.nonce,reviewed.maximumNetworkFeeWei,reviewed.feeWei,e.observation.now]);
 else await c.query("INSERT INTO nevo_robinhood.protocol_fee_attempts(job_id,gas_wallet,nonce,envelope_digest,maximum_network_fee_wei,transaction_value_wei,prepared_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[target.jobId,addr(b.gasWallet),tx.nonce,reviewed.envelopeDigest,reviewed.maximumNetworkFeeWei,reviewed.feeWei,e.observation.now]);
 await c.query("COMMIT");attemptDurable=true;
 stage="signing";await fresh();
 const req=prepareFeeTransportRequest({binding:b,unsigned:e.unsigned,envelopeDigest:reviewed.envelopeDigest,authKey:keyText,appSecret:secret,now:clock(),expiresAt:approval.terms.expiresAt*1000,maximumNetworkFeeWei:e.ownerGasCapWei,ownerTotalCapWei:e.ownerTotalCapWei});
 const response=await fetchImpl(req.url,{method:"POST",headers:req.headers,body:JSON.stringify(req.body),redirect:"error",signal:AbortSignal.timeout(10000)});
 const rawText=await response.text();if(Buffer.byteLength(rawText)>16384)throw deny();
 const body=JSON.parse(rawText),verified=verifyFeeTransportResponse({binding:b,unsigned:e.unsigned,httpStatus:response.status,response:body});
 txHash=verified.txHash;
 stage="hash";await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[attempt]}=await c.query("SELECT envelope_digest FROM nevo_robinhood."+attemptTable+" WHERE job_id=$1",[target.jobId]);
 if(attempt?.envelope_digest!==verified.envelopeDigest)throw deny();
 if(versioned)await c.query("INSERT INTO nevo_robinhood.protocol_fee_versioned_hashes(job_id,generation,tx_hash,envelope_digest) VALUES($1,$2,$3,$4)",[target.jobId,generation,txHash,verified.envelopeDigest]);
 else if(successor)await c.query("INSERT INTO nevo_robinhood.protocol_fee_generation_hashes(job_id,tx_hash,envelope_digest) VALUES($1,$2,$3)",[target.jobId,txHash,verified.envelopeDigest]);
 else await c.query("INSERT INTO nevo_robinhood.protocol_fee_hashes(job_id,tx_hash) VALUES($1,$2)",[target.jobId,txHash]);await c.query("COMMIT");hashDurable=true;
 stage="broadcast";await fresh();
 // Exactly one submission call. A timeout or mismatched response is not
 // permission to repeat it; recovery observes the durable hash only.
 const sent=await provider.broadcastTransaction(body.data.signed_transaction);
 if(sent?.hash!==txHash)throw deny();
 return result("one_shot_submitted_receipt_pending",{paymentAuthorized:true,broadcast:true,txHash});
 }catch{
 if(c)await c.query("ROLLBACK").catch(()=>{});
 return result(hashDurable?"hash_recorded_manual_receipt_review":attemptDurable?"attempt_manual_review":"one_shot_blocked",{stage,...(hashDurable?{txHash}:{}),broadcast:stage==="broadcast"?"unknown":false});
 }finally{if(c)c.release();}
}
