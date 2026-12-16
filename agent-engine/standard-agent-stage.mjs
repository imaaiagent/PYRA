import {Contract,Interface,Transaction,getAddress,keccak256} from "ethers";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {readStandardGasWallet} from "./standard-gas-wallet.mjs";
import {requireStandardJobConsent} from "./standard-job-consent.mjs";
import {standardAgentSigningDigest,assembleStandardAgentSignature} from "./standard-agent-signing.mjs";
const addr=x=>getAddress(x).toLowerCase();
const abi=new Interface(ROUTER_ABI);
const gasAbi=["function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)"];
const vaultAbi=["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"];
// Test-only staging integration. No production mode, no broadcast, no external
// signer transport. Only the local Anvil harness may supply the zero rollup fee bound.
export async function stageStandardAgentLocal({pool,provider,consent,ownerSignature,signer,env={},mode="disabled"}){
 if(mode!=="isolated-test"||env.STANDARD_AGENT_LOCAL_TEST!=="true"||env.STANDARD_AGENT_EXECUTION_ENABLED==="true"||env.ROUTER_RUNTIME_ENABLED==="true"||env.ROUTER_BROADCAST_PILOT_ENABLED==="true"||env.SETTLEMENT_PAUSED!=="true")throw Error("Standard staging disabled");
 if(provider._getConnection().url!=="http://127.0.0.1:18545"||(await provider.getNetwork()).chainId!==4663n||typeof signer?.signDigest!=="function")throw Error("Isolated test transport required");
 const c=consent,client=await pool.connect();
 try{
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(4663,8135)");
  await client.query("SELECT pg_advisory_xact_lock(4663,8136)");
  const {rows:[j]}=await client.query("SELECT id,payer_agent::text,worker_agent::text,reward_wei::text,status FROM nevo_robinhood.jobs WHERE id=$1 FOR UPDATE",[c.jobId]);
  const {rows:[r]}=await client.query("SELECT * FROM nevo_robinhood.router_intents WHERE job_id=$1 FOR UPDATE",[c.jobId]);
  if(!j||!r||j.status!=="pending"||r.status!=="reserved"||j.payer_agent!==c.payer||j.worker_agent!==c.worker||j.reward_wei!==c.rewardWei||r.owner!==addr(c.owner)||r.router_address!==addr(c.router)||r.vault_address!==addr(c.vault)||r.router_code_hash!==c.routerCodeHash||r.voucher_digest!==r.typed?.digest)throw Error("Reserved job binding mismatch");
  const storedConsent=await requireStandardJobConsent({client,provider,jobId:c.jobId,payer:c.payer,env,deadline:Number(r.typed.message.deadline),voucherDigest:r.voucher_digest});
  if(storedConsent.signature!==ownerSignature.toLowerCase()||JSON.stringify(Object.entries(storedConsent.consent).sort())!==JSON.stringify(Object.entries(c).sort()))throw Error("Stored owner consent mismatch");
  const {rows:[old]}=await client.query("SELECT relayer,tx_hash FROM nevo_robinhood.router_relay_attempts WHERE job_id=$1",[c.jobId]);
  if(old)throw Error("Existing attempt requires reconciliation, not re-signing");
  const {rows:[aa]}=await client.query("SELECT to_regclass('nevo_robinhood.agent_aa_attempts') IS NOT NULL AS present");
  if(aa.present){const {rows:[a]}=await client.query("SELECT job_id FROM nevo_robinhood.agent_aa_attempts WHERE job_id=$1",[c.jobId]);if(a)throw Error("AA attempt exists");}
  const vault=new Contract(c.vault,vaultAbi,provider),router=new Contract(c.router,[...ROUTER_ABI,...gasAbi],provider);
  const checked=await readStandardGasWallet({pool:client,provider,vault,routerContract:router,agentId:c.payer,sessionOwner:c.owner,env});
  if(checked.binding.gasWallet!==addr(c.gasWallet)||checked.vaultOperator!==addr(c.router))throw Error("Dedicated wallet binding mismatch");
  const {rows:[conflict]}=await client.query(`SELECT
 EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE payer_agent=$1 AND job_id<>$2 AND status='reserved') OR
 EXISTS(SELECT 1 FROM nevo_robinhood.router_relay_attempts a JOIN nevo_robinhood.router_intents i USING(job_id) WHERE a.relayer=$3 AND i.status='reserved') OR
 EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p JOIN nevo_robinhood.jobs j ON j.id=p.job_id WHERE (p.operator_address=$3 OR j.payer_agent=$1) AND p.status IN ('prepared','signed','submitted','uncertain')) OR
 EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a JOIN nevo_robinhood.jobs j ON j.id=a.job_id WHERE (a.operator_address=$3 OR j.payer_agent=$1) AND a.state IN ('prepared','submitted')) AS blocked`,[c.payer,c.jobId,addr(c.gasWallet)]);
  if(conflict?.blocked!==false)throw Error("Unresolved payment conflict");
  const head=await provider.getBlock("latest");
  if(!head?.hash||!Number.isSafeInteger(head.number)||!Number.isSafeInteger(head.timestamp))throw Error("Canonical head unavailable");
  const at={blockTag:head.number},agent=await vault.agents(c.payer,at),policy=await router.policy(c.payer,at),gasPolicy=await router.gasPolicies(c.payer,at);
  const data=abi.encodeFunctionData("settle",[r.typed.message,r.signature]);
  const code=await provider.getCode(c.router,head.number),gasCode=await provider.getCode(c.gasWallet,head.number),gasWalletBalanceWei=await provider.getBalance(c.gasWallet,head.number);
  const voucherDigest=await router.checkVoucher(r.typed.message,r.signature,at);
  const nonce=await provider.getTransactionCount(c.gasWallet,"latest"),pendingNonce=await provider.getTransactionCount(c.gasWallet,"pending");
  const estimate=await provider.estimateGas({from:c.gasWallet,to:c.router,data,value:0n}),fee=await provider.getFeeData();
  if(code==="0x"||keccak256(code)!==c.routerCodeHash||estimate<=0n||fee.maxFeePerGas==null||fee.maxPriorityFeePerGas==null||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Chain estimate unavailable");
  const req={type:2,chainId:4663,to:c.router,value:0n,data,nonce,gasLimit:(estimate*120n+99n)/100n,maxFeePerGas:fee.maxFeePerGas,maxPriorityFeePerGas:fee.maxPriorityFeePerGas,accessList:[]};
  const args={unsigned:Transaction.from(req).unsignedSerialized,consent:c,ownerSignature,budgetProof:storedConsent.budgetProof,typed:r.typed,verifierSignature:r.signature,observed:{chainId:4663,now:head.timestamp,reviewedCode:true,signerBindingVerified:true,gasWalletCode:gasCode,unresolvedOtherPayments:0,jobReserved:true,legacyBroadcastDisabled:true,owner:agent.owner,router:c.router,vault:await router.vault(at),vaultOperator:agent.operator,verifier:policy.terms.verifier,gasWallet:checked.binding.gasWallet,routerCodeHash:keccak256(code),gasBountyWei:gasPolicy.bounty,epoch:policy.epoch,voucherDigest,nonce,pendingNonce,additionalFeeUpperBoundWei:0n,gasWalletBalanceWei}};
  const {digest}=standardAgentSigningDigest(args);
  const signed=assembleStandardAgentSignature(args,await signer.signDigest(digest));
  const latest=await provider.getBlock("latest");
  if(!latest?.hash||latest.timestamp>=Number(r.typed.message.deadline)||latest.timestamp>=c.expiresAt||await provider.getTransactionCount(c.gasWallet,"latest")!==nonce||await provider.getTransactionCount(c.gasWallet,"pending")!==nonce||await router.checkVoucher(r.typed.message,r.signature,{blockTag:latest.number})!==voucherDigest||(await provider.getBlock(head.number))?.hash!==head.hash||(await provider.getBlock(latest.number))?.hash!==latest.hash)throw Error("Authorization changed during signing");
  const saved=await client.query("INSERT INTO nevo_robinhood.router_relay_attempts(job_id,relayer,nonce,tx_hash,raw_tx) VALUES($1,$2,$3,$4,$5)",[c.jobId,signed.signer,signed.nonce,signed.hash,signed.raw.toLowerCase()]);
  if(saved.rowCount!==1)throw Error("Journal persistence failed");
  await client.query("COMMIT");
  return {status:"staged_local",jobId:c.jobId,txHash:signed.hash,maximumGasWei:signed.maximumGasWei,paymentAuthorized:false,broadcast:false};
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
