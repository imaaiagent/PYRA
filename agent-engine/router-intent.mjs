import {getAddress,keccak256} from "ethers";
import {prepareRouterCandidate,checkSignedRouterCandidate,inspectRouterReceipt,ROUTER_ABI} from "./router-settlement.mjs";
import {Interface,id} from "ethers";
import {requireStandardJobConsent} from "./standard-job-consent.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const legacyFlags=["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
const addr=x=>getAddress(x).toLowerCase();
function target(env,jobId,owner){
 return env.ROUTER_INTENT_PILOT_ENABLED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&env.SETTLEMENT_PAUSED==="true"&&uuid.test(jobId||"")&&env.ROUTER_TEST_JOB_ID===jobId&&/^[1-9][0-9]{0,77}$/.test(env.ROUTER_TEST_PAYER_AGENT_ID||"")&&(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").some(x=>x.trim().toLowerCase()===owner)&&legacyFlags.every(k=>env[k]!=="true");
}
// Internal exact-job pilot helper only; no route, issuer, scheduler or signing transport.
// A verifier must not release a signed voucher to a relayer before this commit.
async function persistRouterIntent({pool,provider,jobId,sessionOwner,signature,deadline,env=process.env,contract,verify,issuer}){
 const owner=addr(sessionOwner);
 if(!target(env,jobId,owner)||(!issuer&&(typeof signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(signature)))||(issuer&&env.ROUTER_VOUCHER_ISSUER_PILOT_ENABLED!=="true"))throw Error("Router intent pilot disabled or invalid target");
 const routerAddress=addr(env.ROUTER_ADDRESS),vaultAddress=addr(env.ROBINHOOD_VAULT_ADDRESS),routerCodeHash=env.ROUTER_CODE_HASH;
 if(!/^0x[0-9a-f]{64}$/i.test(routerCodeHash||""))throw Error("Router code hash required");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[j]}=await c.query("SELECT id,payer_agent::text FROM nevo_robinhood.jobs WHERE id=$1 AND status='pending' FOR UPDATE",[jobId]);
 if(!j||j.payer_agent!==env.ROUTER_TEST_PAYER_AGENT_ID)throw Error("Router payer target mismatch");
 // Standard wallet identity is a database fact, not a caller-selectable flag.
 const {rows:[schema]}=await c.query("SELECT to_regclass('nevo_robinhood.standard_gas_wallets') IS NOT NULL AS present");
 let standard=false;
 if(schema?.present===true){
  const {rows:[binding]}=await c.query("SELECT state FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1 FOR UPDATE",[j.payer_agent]);
  standard=Boolean(binding);
 }
 const {rows:[privySchema]}=await c.query("SELECT to_regclass('nevo_robinhood.standard_privy_wallet_reviews') IS NOT NULL AS present");
 if(privySchema?.present===true){
  const {rows:[privy]}=await c.query("SELECT agent_id FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=$1 FOR UPDATE",[j.payer_agent]);
  if(privy)throw Error("Privy wallet review is not execution authorization");
 }
 if(standard&&(!issuer||env.STANDARD_AGENT_LOCAL_TEST!=="true"))throw Error("Standard wallet requires isolated authorized issuer");
 const {rows:[existing]}=await c.query("SELECT voucher_digest,signature,owner,router_address,router_code_hash,vault_address,typed,status FROM nevo_robinhood.router_intents WHERE job_id=$1",[jobId]);
 if(existing){
  if(existing.owner!==owner||existing.router_address!==routerAddress||existing.router_code_hash!==routerCodeHash.toLowerCase()||existing.vault_address!==vaultAddress||(!issuer&&(existing.signature!==signature.toLowerCase()||existing.typed?.message?.deadline!==String(deadline))))throw Error("Existing router intent requires review");
  await c.query("COMMIT");return {jobId,status:existing.status,voucherDigest:existing.voucher_digest,paymentAuthorized:false,broadcast:false};
 }
 const {rows:[runtime]}=await c.query("SELECT agent_id::text FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 AND lower(owner)=$2 AND config->>'enabled'='true' FOR UPDATE",[j.payer_agent,owner]);
 if(!runtime)throw Error("Current owner runtime required");
 const candidate=await prepareRouterCandidate({pool:c,provider,jobId,sessionOwner:owner,routerAddress,routerCodeHash,vaultAddress,deadline,contract,verify});
 if(standard||env.STANDARD_AGENT_LOCAL_TEST==="true")await requireStandardJobConsent({client:c,provider,jobId,payer:j.payer_agent,env,candidate,deadline});
 if(issuer){
  if(addr(await issuer.getAddress())!==addr(candidate.verifier))throw Error("Configured verifier mismatch");
  // Only a trusted, separately controlled verifier adapter. It must not publish
  // signatures, broadcast, or disclose them in logs. No generic API is exposed.
  try{signature=await issuer.signTypedData(candidate.typed.domain,structuredClone(candidate.typed.types),structuredClone(candidate.typed.message));}catch{throw Error("Voucher issuance unavailable");}
 }
 const checked=await checkSignedRouterCandidate({provider,candidate,signature});
 // Re-check latest policy/chain before committing: never release a voucher
 // that already expired or whose current epoch/authorization was revoked.
 const latest=await provider.getBlock("latest");
 if(!latest?.hash||!Number.isSafeInteger(latest.number)||!Number.isSafeInteger(latest.timestamp)||latest.number<candidate.head.number||latest.timestamp>=deadline)throw Error("Voucher window changed");
 if(await candidate.contract.checkVoucher(candidate.typed.message,signature,{blockTag:latest.number})!==candidate.typed.digest||(await provider.getBlock(latest.number))?.hash!==latest.hash)throw Error("Current router authorization changed");
 const t=checked.typed,m=t.message;
 if(checked.status!=="router_simulation_passed"||checked.paymentAuthorized!==false||m.payer!==j.payer_agent)throw Error("Router preview mismatch");
 const saved=await c.query("INSERT INTO nevo_robinhood.router_intents(job_id,payer_agent,worker_agent,reward_wei,owner,router_address,router_code_hash,vault_address,voucher_digest,typed,signature,observed_from_block) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",[jobId,m.payer,m.worker,m.reward,owner,routerAddress,routerCodeHash.toLowerCase(),vaultAddress,t.digest,JSON.stringify(t),signature.toLowerCase(),checked.checkedBlock]);
 if(saved.rowCount!==1)throw Error("Router reservation failed");
 await c.query("COMMIT");return {jobId,status:"reserved",voucherDigest:t.digest,paymentAuthorized:false,broadcast:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function reserveRouterIntent(args){return persistRouterIntent({...args,issuer:undefined});}
// Internal restricted pilot only. Signing stays inside the locked reservation
// transaction; no signature is returned by this function.
export async function issueRouterIntent({issuer,...args}){
 if(typeof issuer?.getAddress!=="function"||typeof issuer?.signTypedData!=="function")throw Error("Verifier adapter required");
 return persistRouterIntent({...args,issuer,signature:undefined});
}
// Observe an exact previously persisted voucher; no signer or broadcast access.
// Allowed while execution is paused so confirmed receipts remain reconcilable.
export async function reconcileRouterIntent({pool,provider,jobId,txHash}){
 if(!uuid.test(jobId||"")||!/^0x[0-9a-f]{64}$/.test(txHash||""))throw Error("Invalid router receipt target");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[j]}=await c.query("SELECT id,status,payer_agent::text,worker_agent::text,reward_wei::text FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
 const {rows:[r]}=await c.query("SELECT * FROM nevo_robinhood.router_intents WHERE job_id=$1 FOR UPDATE",[jobId]);
 if(!j||!r||r.typed?.digest!==r.voucher_digest||r.typed?.message?.payer!==j.payer_agent||r.typed?.message?.worker!==j.worker_agent||r.typed?.message?.reward!==j.reward_wei)throw Error("Router intent binding mismatch");
 if(r.status==="confirmed"){
  if(r.tx_hash!==txHash||j.status!=="completed")throw Error("Confirmed router intent mismatch");
  await c.query("COMMIT");return {jobId,status:"confirmed",paymentConfirmed:true};
 }
 if(j.status!=="pending"||r.status!=="reserved")throw Error("Router intent unavailable");
 const checked=await inspectRouterReceipt({provider,routerAddress:r.router_address,vaultAddress:r.vault_address,typed:r.typed,signature:r.signature,txHash});
 if(checked.paymentConfirmed!==true){await c.query("COMMIT");return {jobId,...checked};}
 const block=await provider.getBlock(checked.blockNumber),code=await provider.getCode(r.router_address,checked.blockNumber);
 if(!block?.hash||block.hash!==checked.blockHash||code==="0x"||keccak256(code)!==r.router_code_hash||(await provider.getBlock(checked.blockNumber))?.hash!==block.hash)throw Error("Router receipt code mismatch");
 const saved=await c.query("UPDATE nevo_robinhood.router_intents SET status='confirmed',tx_hash=$2,confirmed_block=$3,gas_bounty_wei=$4 WHERE job_id=$1 AND status='reserved'",[jobId,txHash,checked.blockNumber,checked.gasBountyWei]);
 const updated=await c.query("UPDATE nevo_robinhood.jobs SET status='completed',approved_at=now() WHERE id=$1 AND status='pending'",[jobId]);
 if(saved.rowCount!==1||updated.rowCount!==1)throw Error("Router accounting transition failed");
 await c.query("COMMIT");return {jobId,...checked};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}

const routerAbi=new Interface(ROUTER_ABI);
// Bounded, read-only chain scan followed by existing atomic reconciliation.
// Does not resubmit or release an expired intent. Cursor is caller-held, and
// must be reset to the stored lower bound after a restart for complete coverage.
export async function recoverRouterByEvent({pool,provider,jobId,cursor}){
 if(!uuid.test(jobId||"")||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid router recovery target");
 const {rows:[r]}=await pool.query("SELECT status,tx_hash,router_address,router_code_hash,typed,observed_from_block FROM nevo_robinhood.router_intents WHERE job_id=$1",[jobId]);
 if(!r)throw Error("Router intent unavailable");
 if(r.status==="confirmed")return reconcileRouterIntent({pool,provider,jobId,txHash:r.tx_hash});
 const start=Number(r.observed_from_block),m=r.typed?.message;
 if(r.status!=="reserved"||r.observed_from_block==null||!Number.isSafeInteger(start)||start<1||m?.jobId!==id("VERION_JOB_V1:"+jobId))throw Error("Router recovery binding unavailable");
 const from=cursor??start;
 if(!Number.isSafeInteger(from)||from<start)throw Error("Invalid recovery cursor");
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.number)||!Number.isSafeInteger(head.timestamp))throw Error("Chain head unavailable");
 const finalized=head.number-11;
 if(from>finalized)return {jobId,status:"awaiting_finality",nextCursor:from,paymentConfirmed:false};
 const to=Math.min(finalized,from+499),router=addr(r.router_address);
 const anchor=await provider.getBlock(to);
 if(!anchor?.hash||keccak256(await provider.getCode(router,to))!==r.router_code_hash)throw Error("Router recovery code unavailable");
 const logs=await provider.getLogs({address:router,fromBlock:from,toBlock:to,topics:[routerAbi.getEvent("JobSettled").topicHash,m.jobId]});
 if((await provider.getBlock(to))?.hash!==anchor.hash||logs.length>1)throw Error("Ambiguous router recovery scan");
 if(logs.length===1){
  const log=logs[0];
  if(addr(log.address)!==router||log.removed||!Number.isSafeInteger(log.blockNumber)||log.blockNumber<from||log.blockNumber>to)throw Error("Invalid router recovery log");
  return reconcileRouterIntent({pool,provider,jobId,txHash:log.transactionHash});
 }
 return {jobId,status:to<finalized?"scan_incomplete":head.timestamp>Number(m.deadline)?"expired_review_required":"no_confirmed_event",nextCursor:to+1,paymentConfirmed:false};
}
