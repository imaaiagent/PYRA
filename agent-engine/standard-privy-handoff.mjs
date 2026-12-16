import {createPublicKey,createPrivateKey,publicEncrypt,privateDecrypt,createHash,constants} from "node:crypto";
import {verifyTypedData,getAddress,Wallet,Interface,keccak256,toQuantity} from "ethers";
import {routerTypedData,ROUTER_ABI} from "./router-settlement.mjs";
import {verifyPrivyProductionConsent,readSettlementIdentity,stageLockedPrivyMainnetAttempt,reserveLockedPrivyProductionVoucher} from "./standard-settlement-identity.mjs";
const addr=x=>getAddress(x).toLowerCase();
const digest=x=>"0x"+createHash("sha256").update(x).digest("hex");
const deny=()=>Error("Privy encrypted handoff rejected");
const base={paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false};
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED"];
function gate(env,role){
 return env.STANDARD_PRIVY_HANDOFF_ENABLED==="true"&&env.STANDARD_PRIVY_HANDOFF_ACK==="encrypted-voucher-only-v1"&&env.STANDARD_PRIVY_HANDOFF_ROLE===role&&env.SETTLEMENT_PAUSED==="true"&&env.STANDARD_PRIVY_CREDENTIAL_SCOPE==="read_only"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&!flags.some(k=>env[k]==="true")&&/^0x[0-9a-f]{64}$/.test(env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST||"")&&/^0x[0-9a-f]{64}$/.test(env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST||"")&&!!env.STANDARD_PRIVY_TEST_JOB_ID&&!!env.STANDARD_PRIVY_TEST_AGENT_ID;
}
function keyInfo(key,expected){
 const publicKey=key.type==="public"?key:createPublicKey(key);
 if(publicKey.asymmetricKeyType!=="rsa"||publicKey.asymmetricKeyDetails.modulusLength!==3072||publicKey.asymmetricKeyDetails.publicExponent!==65537n||digest(publicKey.export({format:"der",type:"spki"}))!==expected)throw deny();
 return publicKey;
}
async function load({c,provider,env}){
 const jobId=env.STANDARD_PRIVY_TEST_JOB_ID;
 const {rows:[r]}=await c.query("SELECT * FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[jobId]);
 if(!r||r.proof_digest!==env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST)throw deny();
 const {rows:[j]}=await c.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 AND proof_digest=$2",[jobId,r.proof_digest]);
 if(!j||String(j.payer_agent)!==env.STANDARD_PRIVY_TEST_AGENT_ID)throw deny();
 const b=await readSettlementIdentity({client:c,agentId:String(j.payer_agent)});
 if(b?.provider!=="privy"||b.owner!==addr(env.ROUTER_TEST_OWNER)||b.policyDigest!==j.policy_digest||b.walletDigest!==j.wallet_digest||b.appId!==env.STANDARD_PRIVY_APP_ID||b.walletId!==env.STANDARD_PRIVY_TEST_WALLET_ID||b.policyId!==env.STANDARD_PRIVY_TEST_POLICY_ID)throw deny();
 const h=await provider.getBlock("latest"),old=await provider.getBlock(Number(j.reviewed_block));
 if((await provider.getNetwork()).chainId!==4663n||!h?.hash||old?.hash!==j.reviewed_block_hash||old.timestamp!==Number(j.reviewed_at)||h.timestamp<Number(r.reserved_at)||Number(r.deadline)-h.timestamp<30||(await provider.getBlock(h.number))?.hash!==h.hash)throw deny();
 const proof=verifyPrivyProductionConsent({binding:b,consent:j.consent,epoch:String(j.epoch),evidenceDigest:j.evidence_digest,signature:j.signature,now:h.timestamp});
 const typed=routerTypedData({routerAddress:j.consent.router,job:{id:jobId,payer_agent:j.consent.payer,worker_agent:j.consent.worker,reward_wei:j.consent.rewardWei,result_digest:j.evidence_digest.slice(2)},epoch:String(j.epoch),deadline:Number(r.deadline)});
 if(proof.digest!==r.proof_digest||typed.digest!==r.voucher_digest||String(r.maximum_fee_wei)!==j.consent.maxGasWei)throw deny();
 const {rows:[attempt]}=await c.query("SELECT job_id FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1",[jobId]);
 if(attempt)throw deny();
 return {r,j,typed};
}
function verifySignature(j,typed,signature){
 if(typeof signature!=="string"||!/^0x[0-9a-f]{130}$/.test(signature)||addr(verifyTypedData(typed.domain,typed.types,typed.message,signature))!==addr(j.consent.verifier))throw deny();
}
function options(key,r,keyDigest){
 return {key,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:"sha256",oaepLabel:Buffer.from(["VERION_PRIVY_HANDOFF_V1",r.job_id,r.proof_digest,r.voucher_digest,keyDigest].join(":"))};
}
// Only accepts a signature already obtained under a separate approved
// verifier operation. No key access, signing, RPC POST, or submission.
export async function storePrivyHandoff({pool,provider,env={},publicKey,verifierSignature}){
 if(!gate(env,"verifier")||env.STANDARD_PRIVY_RUNTIME_AUTH_KEY||env.STANDARD_PRIVY_RUNTIME_APP_SECRET||env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY)return {...base,status:"disabled"};
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {r,j,typed}=await load({c,provider,env});
 verifySignature(j,typed,verifierSignature);
 const key=keyInfo(createPublicKey(publicKey),env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST);
 const encrypted=publicEncrypt(options(key,r,env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST),Buffer.from(verifierSignature.slice(2),"hex"));
 const inserted=await c.query("INSERT INTO nevo_robinhood.privy_voucher_handoffs(job_id,proof_digest,voucher_digest,key_digest,ciphertext) VALUES($1,$2,$3,$4,$5)",[r.job_id,r.proof_digest,r.voucher_digest,env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST,encrypted]);
 if(inserted.rowCount!==1)throw deny();
 await c.query("COMMIT");return {...base,status:"encrypted_handoff_recorded",jobId:r.job_id};
 }catch{await c.query("ROLLBACK").catch(()=>{});return {...base,status:"handoff_blocked"};}finally{c.release();}
}
// Private worker-only consumption. The signature stays in process memory
// and is passed directly into the existing locked attempt staging function.
// Never expose this return value via logs or a client-facing endpoint.
export async function readPrivyHandoff({pool,provider,env={},privateKey}){
 if(!gate(env,"payment")||env.ROUTER_VERIFIER_PRIVATE_KEY)throw deny();
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {r,j,typed}=await load({c,provider,env});
 const {rows:[row]}=await c.query("SELECT * FROM nevo_robinhood.privy_voucher_handoffs WHERE job_id=$1",[r.job_id]);
 if(!row||row.proof_digest!==r.proof_digest||row.voucher_digest!==r.voucher_digest||row.key_digest!==env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST||!Buffer.isBuffer(row.ciphertext)||row.ciphertext.length!==384)throw deny();
 const key=createPrivateKey(privateKey);keyInfo(key,row.key_digest);
 const raw=privateDecrypt(options(key,r,row.key_digest),row.ciphertext);
 if(raw.length!==65)throw deny();
 const verifierSignature="0x"+raw.toString("hex");raw.fill(0);
 verifySignature(j,typed,verifierSignature);
 await c.query("COMMIT");return {jobId:r.job_id,proofDigest:r.proof_digest,verifierSignature};
 }catch{await c.query("ROLLBACK").catch(()=>{});throw deny();}finally{c.release();}
}

// Payment worker receives only encrypted handoff and its decryption key.
// The existing locked stage revalidates all chain/provider facts and
// consumes the job's one immutable execution attempt; no signing here.
export async function stageFromPrivyHandoff({pool,provider,env={},privateKey}){
 const received=await readPrivyHandoff({pool,provider,env,privateKey});
 return stageLockedPrivyMainnetAttempt({pool,provider,env,sessionOwner:env.ROUTER_TEST_OWNER,agentId:env.STANDARD_PRIVY_TEST_AGENT_ID,verifierSignature:received.verifierSignature});
}

// Dedicated verifier worker. An owner proof alone does not enable this:
// require an independently selected exact-job release digest and explicit
// role-specific opt-in. Reserve durably before producing any signature.
// A reservation with no handoff is deliberately terminal for automation.
export async function issuePrivyWorkerHandoff({pool,provider,env=process.env}){
 if(!gate(env,"verifier")||env.STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED!=="true"||
 env.STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ACK!=="exact-job-verifier-v1"||
 env.STANDARD_PRIVY_LIVE_JOB_APPROVAL_PROOF_DIGEST!==env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST||
 env.STANDARD_PRIVY_RUNTIME_AUTH_KEY||env.STANDARD_PRIVY_RUNTIME_APP_SECRET||env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY||
 env.ROUTER_RELAYER_PRIVATE_KEY||env.STANDARD_PRIVY_ACCOUNTING_ENABLED==="true")return {...base,status:"disabled"};
 try{
 const key=keyInfo(createPublicKey(env.STANDARD_PRIVY_HANDOFF_PUBLIC_KEY),env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST);
 const verifier=new Wallet(env.ROUTER_VERIFIER_PRIVATE_KEY);
 if(addr(verifier.address)!==addr(env.ROUTER_VERIFIER_ADDRESS))throw deny();
 const {rows:[prior]}=await pool.query("SELECT consent FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 AND proof_digest=$2",[env.STANDARD_PRIVY_TEST_JOB_ID,env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST]);
 if(!prior||addr(prior.consent.verifier)!==addr(verifier.address))throw deny();
 const reserved=await reserveLockedPrivyProductionVoucher({pool,provider,env,sessionOwner:env.ROUTER_TEST_OWNER,agentId:env.STANDARD_PRIVY_TEST_AGENT_ID});
 if(reserved.status!=="production_voucher_reserved_unsigned")throw deny();
 const client=await pool.connect();
 let signature;
 try{
 await client.query("BEGIN");
 await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
 await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {r,j,typed}=await load({c:client,provider,env});
 const {rows:[existing]}=await client.query("SELECT job_id FROM nevo_robinhood.privy_voucher_handoffs WHERE job_id=$1",[r.job_id]);
 if(existing||addr(j.consent.verifier)!==addr(verifier.address)||r.voucher_digest!==reserved.voucherDigest)throw deny();
 signature=await verifier.signTypedData(typed.domain,typed.types,typed.message);
 verifySignature(j,typed,signature);
 const encrypted=publicEncrypt(options(key,r,env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST),Buffer.from(signature.slice(2),"hex"));
 const inserted=await client.query("INSERT INTO nevo_robinhood.privy_voucher_handoffs(job_id,proof_digest,voucher_digest,key_digest,ciphertext) VALUES($1,$2,$3,$4,$5)",[r.job_id,r.proof_digest,r.voucher_digest,env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST,encrypted]);
 if(inserted.rowCount!==1)throw deny();
 await client.query("COMMIT");
 return {...base,status:"worker_handoff_recorded",jobId:r.job_id};
 }catch{await client.query("ROLLBACK").catch(()=>{});throw deny();}finally{signature=undefined;client.release();}
 }catch{return {...base,status:"worker_handoff_blocked"};}
}

 
// Incident-only historical RPC diagnostics. No new voucher, signer request,
// attempt, journal mutation or broadcast. No calldata/signature/error payloads logged.
export async function diagnoseHistoricalPrivyHandoff({pool,provider,env=process.env}){
 const report={...base,status:"historical_diagnostic_blocked",checks:{}};
 if(env.STANDARD_PRIVY_HISTORICAL_DIAGNOSTIC_ENABLED!=="true"||env.STANDARD_PRIVY_HANDOFF_ROLE!=="payment"||env.SETTLEMENT_PAUSED!=="true"||env.STANDARD_PRIVY_CREDENTIAL_SCOPE!=="read_only"||env.STANDARD_PRIVY_COORDINATED_PILOT_ENABLED==="true"||env.STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED==="true"||env.STANDARD_PRIVY_LIVE_BROADCAST_ENABLED==="true"||env.STANDARD_PRIVY_HANDOFF_ENABLED==="true"||env.STANDARD_PRIVY_CONSENT_UI_ENABLED==="true"||flags.some(k=>env[k]==="true")||env.ROUTER_VERIFIER_PRIVATE_KEY)return report;
 const jobId=env.STANDARD_PRIVY_TEST_JOB_ID,block=Number(env.STANDARD_PRIVY_HISTORICAL_DIAGNOSTIC_BLOCK);
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(jobId||"")||!Number.isSafeInteger(block)||block<=0)return report;
 let phase="journal",client;
 const errorCode=e=>e?.code==="CALL_EXCEPTION"?"call_exception":e?.code==="BAD_DATA"?"bad_data":e?.code==="INVALID_ARGUMENT"?"invalid_argument":e?.code==="UNSUPPORTED_OPERATION"?"unsupported_operation":e?.code==="NETWORK_ERROR"?"network_error":e?.code==="TIMEOUT"?"timeout":e?.code==="SERVER_ERROR"?"server_error":e?.code==="UNKNOWN_ERROR"?"rpc_unknown_error":e?.code===-32602||e?.info?.error?.code===-32602?"rpc_invalid_params":e?.info?.error?.code===-32601?"rpc_method_not_found":"rejected";
 async function check(label,fn){try{const value=await fn();report.checks[label]={ok:true,...value};}catch(e){report.checks[label]={ok:false,code:errorCode(e)};}}
 try{
 client=await pool.connect();await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");await client.query("SET LOCAL statement_timeout='5000ms'");
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[jobId]);
 if(!r)throw deny();
 const {rows:[j]}=await client.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 AND proof_digest=$2",[jobId,r.proof_digest]);
 const {rows:[h]}=await client.query("SELECT * FROM nevo_robinhood.privy_voucher_handoffs WHERE job_id=$1",[jobId]);
 const {rows:[a]}=await client.query("SELECT EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_hashes WHERE job_id=$1) OR EXISTS(SELECT 1 FROM nevo_robinhood.confirmed_job_payments WHERE job_id=$1) AS blocked",[jobId]);
 const b=await readSettlementIdentity({client,agentId:env.STANDARD_PRIVY_TEST_AGENT_ID});
 if(!j||!h||a?.blocked!==false||!b||String(j.payer_agent)!==env.STANDARD_PRIVY_TEST_AGENT_ID||b.policyDigest!==j.policy_digest||b.walletDigest!==j.wallet_digest||h.proof_digest!==r.proof_digest||h.voucher_digest!==r.voucher_digest||h.key_digest!==env.STANDARD_PRIVY_HANDOFF_KEY_DIGEST)throw deny();
 await client.query("COMMIT");client.release();client=null;
 report.jobId=jobId;
 phase="historical_block";
 const head=await provider.getBlock(block),latest=await provider.getBlock("latest"),old=await provider.getBlock(Number(j.reviewed_block));
 const c=j.consent;
 if((await provider.getNetwork()).chainId!==4663n||!head?.hash||!latest?.hash||latest.number<block+12||latest.timestamp<=Number(r.deadline)||head.timestamp<Number(r.reserved_at)||head.timestamp>=Number(r.deadline)||old?.hash!==j.reviewed_block_hash||old.timestamp!==Number(j.reviewed_at)||keccak256(await provider.getCode(c.router,block))!==c.routerCodeHash||await provider.getCode(c.gasWallet,block)!=="0x")throw deny();
 const proof=verifyPrivyProductionConsent({binding:b,consent:c,epoch:String(j.epoch),evidenceDigest:j.evidence_digest,signature:j.signature,now:head.timestamp});
 const typed=routerTypedData({routerAddress:c.router,job:{id:jobId,payer_agent:c.payer,worker_agent:c.worker,reward_wei:c.rewardWei,result_digest:j.evidence_digest.slice(2)},epoch:String(j.epoch),deadline:Number(r.deadline)});
 if(proof.digest!==r.proof_digest||typed.digest!==r.voucher_digest)throw deny();
 phase="decrypt";
 const key=createPrivateKey(env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY);keyInfo(key,h.key_digest);
 const raw=privateDecrypt(options(key,r,h.key_digest),h.ciphertext);
 if(raw.length!==65){raw.fill(0);throw deny();}
 const signature="0x"+raw.toString("hex");raw.fill(0);verifySignature(j,typed,signature);
 const abi=new Interface(ROUTER_ABI),tag=toQuantity(block),tx={from:addr(c.gasWallet),to:addr(c.router),value:"0x0",data:abi.encodeFunctionData("settle",[typed.message,signature])};
 phase="historical_rpc";
 const feeAbi=new Interface(["function gasEstimateComponents(address,bool,bytes) returns(uint64,uint64,uint256,uint256)"]);
 await check("voucher_check",async()=>{const data=await provider.send("eth_call",[{to:tx.to,from:tx.from,data:abi.encodeFunctionData("checkVoucher",[typed.message,signature])},tag]);return {matches:abi.decodeFunctionResult("checkVoucher",data)[0]===typed.digest};});
 await check("settlement_eth_call",async()=>{await provider.send("eth_call",[tx,tag]);return {};});
 await check("tagged_estimate",async()=>{const v=await provider.send("eth_estimateGas",[tx,tag]);return {units:String(BigInt(v))};});
 await check("nitro_components",async()=>{const data=await provider.send("eth_call",[{from:tx.from,to:"0x00000000000000000000000000000000000000c8",data:feeAbi.encodeFunctionData("gasEstimateComponents",[tx.to,false,tx.data])},tag]);const [total,parent,baseFee]=feeAbi.decodeFunctionResult("gasEstimateComponents",data);return {total:String(total),parent:String(parent),baseFeeWei:String(baseFee)};});
 await check("current_fee_data",async()=>{const p=await provider.getFeeData();return {maxFeeWei:p.maxFeePerGas?.toString()??null,priorityFeeWei:p.maxPriorityFeePerGas?.toString()??null};});
 await check("historical_balance",async()=>({wei:String(await provider.getBalance(tx.from,block))}));
 if((await provider.getBlock(block))?.hash!==head.hash)throw deny();
 return {...report,status:"historical_diagnostic_observed",block,blockTimestamp:head.timestamp,deadline:Number(r.deadline)};
 }catch(e){return {...report,phase,code:errorCode(e)};}finally{if(client){await client.query("ROLLBACK").catch(()=>{});client.release();}}
}
