import {Contract,Interface,Transaction,getAddress,keccak256} from "ethers";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {requireStandardJobConsent} from "./standard-job-consent.mjs";
import {reconcileRouterIntent} from "./router-intent.mjs";
import {standardAgentSigningDigest} from "./standard-agent-signing.mjs";
const addr=x=>getAddress(x).toLowerCase(),abi=new Interface(ROUTER_ABI);
const gasAbi=["function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)"];
const vaultAbi=["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"];
// No production transport. Exact persisted bytes only, no private key or signer.
export async function driveStandardAgentLocal({pool,provider,jobId,env={},mode="disabled",send}){
 if(mode!=="isolated-test"||env.STANDARD_AGENT_LOCAL_TEST!=="true"||env.STANDARD_AGENT_EXECUTION_ENABLED==="true"||env.ROUTER_RUNTIME_ENABLED==="true"||env.ROUTER_BROADCAST_PILOT_ENABLED==="true"||env.SETTLEMENT_PAUSED!=="true"||provider._getConnection().url!=="http://127.0.0.1:18545"||(await provider.getNetwork()).chainId!==4663n)throw Error("Standard local driver disabled");
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(jobId))throw Error("Invalid job");
 const client=await pool.connect();let mined;
 try{
 await client.query("BEGIN");await client.query("SELECT pg_advisory_xact_lock(4663,8135)");await client.query("SELECT pg_advisory_xact_lock(4663,8136)");
 const {rows:[j]}=await client.query("SELECT id,status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[jobId]);
 const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.router_intents WHERE job_id=$1 FOR UPDATE",[jobId]);
 const {rows:[a]}=await client.query("SELECT * FROM nevo_robinhood.router_relay_attempts WHERE job_id=$1",[jobId]);
 const {rows:[s]}=await client.query("SELECT consent,signature FROM nevo_robinhood.standard_job_consents WHERE job_id=$1",[jobId]);
 if(!j||!r||!a||!s||keccak256(a.raw_tx)!==a.tx_hash||r.voucher_digest!==r.typed?.digest)throw Error("Standard journal unavailable");
 const c=s.consent,tx=Transaction.from(a.raw_tx);
 if(!tx.isSigned()||tx.hash!==a.tx_hash||tx.chainId!==4663n||addr(tx.from)!==a.relayer||addr(tx.from)!==addr(c.gasWallet)||addr(tx.to)!==r.router_address||tx.nonce!==Number(a.nonce)||tx.value!==0n||tx.data!==abi.encodeFunctionData("settle",[r.typed.message,r.signature])||tx.gasLimit*tx.maxFeePerGas>BigInt(c.maxGasWei))throw Error("Stored transaction mismatch");
 const receipt=await provider.getTransactionReceipt(a.tx_hash);
 if(receipt){
  if(receipt.hash!==a.tx_hash||addr(receipt.from)!==a.relayer||addr(receipt.to)!==r.router_address||![0,1].includes(receipt.status))throw Error("Receipt mismatch");
  if(await receipt.confirmations()<12){await client.query("COMMIT");return {status:"pending",txHash:a.tx_hash};}
  const block=await provider.getBlock(receipt.blockNumber);
  const actual=receipt.gasUsed*receipt.gasPrice;
  if(block?.hash!==receipt.blockHash||actual<=0n||actual>tx.gasLimit*tx.maxFeePerGas||actual>BigInt(c.maxGasWei)||keccak256(await provider.getCode(r.router_address,receipt.blockNumber))!==r.router_code_hash)throw Error("Receipt gas or canonical identity mismatch");
  mined={hash:a.tx_hash,wallet:a.relayer,block:receipt.blockNumber,blockHash:receipt.blockHash,outcome:receipt.status===1?"confirmed":"failed",gasUsed:String(receipt.gasUsed),gasPrice:String(receipt.gasPrice),actual:String(actual)};
  await client.query("COMMIT");
 }else{
  if(r.status!=="reserved"||j.status!=="pending")throw Error("Job not reserved");
  if(await provider.getTransaction(a.tx_hash)){await client.query("COMMIT");return {status:"pending",txHash:a.tx_hash};}
  const stored=await requireStandardJobConsent({client,provider,jobId,payer:c.payer,env,deadline:Number(r.typed.message.deadline),voucherDigest:r.voucher_digest});
  const head=await provider.getBlock("latest"),at={blockTag:head.number},router=new Contract(c.router,[...ROUTER_ABI,...gasAbi],provider),vault=new Contract(c.vault,vaultAbi,provider);
  const agent=await vault.agents(c.payer,at),policy=await router.policy(c.payer,at),gas=await router.gasPolicies(c.payer,at);
  const codeHash=keccak256(await provider.getCode(c.router,head.number)),nonce=await provider.getTransactionCount(a.relayer,"latest"),pendingNonce=await provider.getTransactionCount(a.relayer,"pending");
  if(nonce!==tx.nonce||pendingNonce!==nonce){await client.query("COMMIT");return {status:"nonce_review_required",txHash:a.tx_hash};}
  standardAgentSigningDigest({unsigned:tx.unsignedSerialized,consent:stored.consent,ownerSignature:stored.signature,budgetProof:stored.budgetProof,typed:r.typed,verifierSignature:r.signature,observed:{chainId:4663,now:head.timestamp,reviewedCode:codeHash===r.router_code_hash,signerBindingVerified:true,gasWalletCode:await provider.getCode(a.relayer,head.number),unresolvedOtherPayments:0,jobReserved:true,legacyBroadcastDisabled:true,owner:agent.owner,router:c.router,vault:await router.vault(at),vaultOperator:agent.operator,verifier:policy.terms.verifier,gasWallet:a.relayer,routerCodeHash:codeHash,gasBountyWei:gas.bounty,epoch:policy.epoch,voucherDigest:await router.checkVoucher(r.typed.message,r.signature,at),nonce,pendingNonce,additionalFeeUpperBoundWei:0n,gasWalletBalanceWei:await provider.getBalance(a.relayer,head.number)}});
  const estimate=await provider.estimateGas({from:a.relayer,to:tx.to,data:tx.data,value:0n});
  if(estimate>tx.gasLimit||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Local gas or head changed");
  let status;
  try{const result=await (send??(raw=>provider.broadcastTransaction(raw)))(a.raw_tx);if(result.hash!==a.tx_hash)throw Error("Broadcast hash mismatch");status="submitted";}catch{status="broadcast_uncertain";}
  await client.query("COMMIT");return {status,txHash:a.tx_hash};
 }
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
 // Reconciliation is idempotent. Gas receipt insertion is a separate
 // transaction; a restart between them repairs the missing gas record.
 const settled=await reconcileRouterIntent({pool,provider,jobId,txHash:mined.hash});
 if(settled.status!==mined.outcome)throw Error("Settlement outcome mismatch");
 const db=await pool.connect();
 try{
 await db.query("BEGIN");await db.query("SELECT pg_advisory_xact_lock(4663,8135)");
 if((await provider.getBlock(mined.block))?.hash!==mined.blockHash)throw Error("Receipt block changed");
 const {rows:[old]}=await db.query("SELECT tx_hash,gas_wallet,block_number::text,block_hash,outcome,gas_used::text,gas_price_wei::text,actual_gas_wei::text FROM nevo_robinhood.standard_gas_receipts WHERE job_id=$1",[jobId]);
 const expected={tx_hash:mined.hash,gas_wallet:mined.wallet,block_number:String(mined.block),block_hash:mined.blockHash,outcome:mined.outcome,gas_used:mined.gasUsed,gas_price_wei:mined.gasPrice,actual_gas_wei:mined.actual};
 if(old){if(Object.keys(expected).some(k=>old[k]!==expected[k]))throw Error("Stored gas receipt mismatch");}
 else await db.query("INSERT INTO nevo_robinhood.standard_gas_receipts(job_id,tx_hash,gas_wallet,block_number,block_hash,outcome,gas_used,gas_price_wei,actual_gas_wei) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",[jobId,...Object.values(expected)]);
 await db.query("COMMIT");return {status:mined.outcome,txHash:mined.hash,actualGasWei:mined.actual,paymentConfirmed:mined.outcome==="confirmed"};
 }catch(e){await db.query("ROLLBACK").catch(()=>{});throw e;}finally{db.release();}
}
