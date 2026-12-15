import {getAddress,keccak256} from "ethers";
import {previewRouterSettlement,inspectRouterReceipt} from "./router-settlement.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const legacyFlags=["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];
const addr=x=>getAddress(x).toLowerCase();
function target(env,jobId,owner){
 return env.ROUTER_INTENT_PILOT_ENABLED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&env.SETTLEMENT_PAUSED==="true"&&uuid.test(jobId||"")&&env.ROUTER_TEST_JOB_ID===jobId&&/^[1-9][0-9]{0,77}$/.test(env.ROUTER_TEST_PAYER_AGENT_ID||"")&&(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").some(x=>x.trim().toLowerCase()===owner)&&legacyFlags.every(k=>env[k]!=="true");
}
// Internal exact-job pilot helper only; no route, issuer, scheduler or signing transport.
// A verifier must not release a signed voucher to a relayer before this commit.
export async function reserveRouterIntent({pool,provider,jobId,sessionOwner,signature,deadline,env=process.env,contract,verify}){
 const owner=addr(sessionOwner);
 if(!target(env,jobId,owner)||typeof signature!=="string"||!/^0x[0-9a-f]{130}$/i.test(signature))throw Error("Router intent pilot disabled or invalid target");
 const routerAddress=addr(env.ROUTER_ADDRESS),vaultAddress=addr(env.ROBINHOOD_VAULT_ADDRESS),routerCodeHash=env.ROUTER_CODE_HASH;
 if(!/^0x[0-9a-f]{64}$/i.test(routerCodeHash||""))throw Error("Router code hash required");
 const c=await pool.connect();
 try{
 await c.query("BEGIN");
 await c.query("SELECT pg_advisory_xact_lock(4663,8135)");
 const {rows:[j]}=await c.query("SELECT id,payer_agent::text FROM nevo_robinhood.jobs WHERE id=$1 AND status='pending' FOR UPDATE",[jobId]);
 if(!j||j.payer_agent!==env.ROUTER_TEST_PAYER_AGENT_ID)throw Error("Router payer target mismatch");
 const {rows:[existing]}=await c.query("SELECT voucher_digest,signature,owner,router_address,router_code_hash,vault_address,typed,status FROM nevo_robinhood.router_intents WHERE job_id=$1",[jobId]);
 if(existing){
  if(existing.owner!==owner||existing.router_address!==routerAddress||existing.router_code_hash!==routerCodeHash.toLowerCase()||existing.vault_address!==vaultAddress||existing.signature!==signature.toLowerCase()||existing.typed?.message?.deadline!==String(deadline))throw Error("Existing router intent requires review");
  await c.query("COMMIT");return {jobId,status:existing.status,voucherDigest:existing.voucher_digest,paymentAuthorized:false,broadcast:false};
 }
 const {rows:[runtime]}=await c.query("SELECT agent_id::text FROM nevo_robinhood.runtime_profiles WHERE agent_id=$1 AND lower(owner)=$2 AND config->>'enabled'='true' FOR UPDATE",[j.payer_agent,owner]);
 if(!runtime)throw Error("Current owner runtime required");
 const checked=await previewRouterSettlement({pool:c,provider,jobId,sessionOwner:owner,routerAddress,routerCodeHash,vaultAddress,deadline,signature,contract,verify});
 const t=checked.typed,m=t.message;
 if(checked.status!=="router_simulation_passed"||checked.paymentAuthorized!==false||m.payer!==j.payer_agent)throw Error("Router preview mismatch");
 const saved=await c.query("INSERT INTO nevo_robinhood.router_intents(job_id,payer_agent,worker_agent,reward_wei,owner,router_address,router_code_hash,vault_address,voucher_digest,typed,signature) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",[jobId,m.payer,m.worker,m.reward,owner,routerAddress,routerCodeHash.toLowerCase(),vaultAddress,t.digest,JSON.stringify(t),signature.toLowerCase()]);
 if(saved.rowCount!==1)throw Error("Router reservation failed");
 await c.query("COMMIT");return {jobId,status:"reserved",voucherDigest:t.digest,paymentAuthorized:false,broadcast:false};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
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
 const saved=await c.query("UPDATE nevo_robinhood.router_intents SET status='confirmed',tx_hash=$2,confirmed_block=$3 WHERE job_id=$1 AND status='reserved'",[jobId,txHash,checked.blockNumber]);
 const updated=await c.query("UPDATE nevo_robinhood.jobs SET status='completed',approved_at=now() WHERE id=$1 AND status='pending'",[jobId]);
 if(saved.rowCount!==1||updated.rowCount!==1)throw Error("Router accounting transition failed");
 await c.query("COMMIT");return {jobId,...checked};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
