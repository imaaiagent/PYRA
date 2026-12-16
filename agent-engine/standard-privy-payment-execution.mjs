import {Contract,Interface,Transaction,getAddress,keccak256,ZeroAddress,toQuantity} from "ethers";
import {createHash,sign} from "node:crypto";
import {canonicalPrivyRequest,parsePrivyAuthorizationKey} from "./standard-privy-auth-transport.mjs";
import {readPrivyHandoff} from "./standard-privy-handoff.mjs";
import {stageLockedPrivyMainnetAttempt,readSettlementIdentity} from "./standard-settlement-identity.mjs";
import {preparePinnedPrivyRequest,reviewPinnedPrivySignedEnvelope} from "./standard-privy-production-signing.mjs";
import {recordPinnedPrivyHash} from "./standard-privy-hash-reconciliation.mjs";
import {routerTypedData,ROUTER_ABI} from "./router-settlement.mjs";
import {auditStandardMainnetFeeReceipt,probeStandardMainnetFee} from "./standard-mainnet-fee.mjs";
import {probePrivyPolicy} from "./standard-privy-policy-probe.mjs";
import {probePrivyWallet} from "./standard-privy-wallet-probe.mjs";
import {remainingPolicyCaps} from "./standard-privy-settlement-audit.mjs";
const addr=x=>getAddress(x).toLowerCase(),abi=new Interface(ROUTER_ABI),hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const base={paymentAuthorized:false,broadcast:false,executionReady:false,retryAllowed:false};
const deny=()=>Error("Privy exact-job payment blocked");
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","ROUTER_RELAYER_WORKER_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED","STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED","STANDARD_PRIVY_ENFORCEMENT_PROBE_ENABLED","STANDARD_PRIVY_VERIFIER_HANDOFF_WORKER_ENABLED","STANDARD_PRIVY_CONSENT_UI_ENABLED","STANDARD_PRIVY_PRODUCTION_CONSENT_JOURNAL_ENABLED"];
// Separate runtime authorization from read-only observations. Only this
// one-shot payment worker can use the dedicated runtime credentials.
export function livePrivyPaymentGate(env){
 return env.STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED==="true"&&env.STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ACK==="exact-job-sign-and-submit-v1"&&
 env.STANDARD_PRIVY_LIVE_BROADCAST_ENABLED==="true"&&env.STANDARD_PRIVY_LIVE_FEE_MODEL_ACK==="nitro-total-gas-v1"&&env.STANDARD_PRIVY_CREDENTIAL_SCOPE==="full_access"&&env.SETTLEMENT_PAUSED==="true"&&env.EXTERNAL_AGENT_ACCESS_MODE==="pilot"&&env.STANDARD_PRIVY_HANDOFF_ROLE==="payment"&&
 hash(env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST)&&env.STANDARD_PRIVY_LIVE_JOB_APPROVAL_PROOF_DIGEST===env.STANDARD_PRIVY_RESERVATION_PROOF_DIGEST&&
 env.STANDARD_PRIVY_LIVE_JOB_APPROVAL_ID===env.STANDARD_PRIVY_TEST_JOB_ID&&!!env.STANDARD_PRIVY_TEST_JOB_ID&&
 /^[1-9][0-9]{0,77}$/.test(env.STANDARD_PRIVY_LIVE_REWARD_WEI||"")&&/^[1-9][0-9]{0,77}$/.test(env.STANDARD_PRIVY_LIVE_MAX_GAS_WEI||"")&&
 /^(0|[1-9][0-9]{0,77})$/.test(env.STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI||"")&&
 env.STANDARD_PRIVY_LIVE_REVERT_FEE_ACK==="true"&&hash(env.STANDARD_PRIVY_FEE_REFERENCE_TX_HASH)&&
 !env.ROUTER_VERIFIER_PRIVATE_KEY&&!env.ROUTER_RELAYER_PRIVATE_KEY&&!env.OPERATOR_PRIVATE_KEY&&
 !flags.some(k=>env[k]==="true");
}
function observationEnv(env){
 const {STANDARD_PRIVY_RUNTIME_AUTH_KEY,STANDARD_PRIVY_RUNTIME_APP_SECRET,STANDARD_PRIVY_HANDOFF_PRIVATE_KEY,...readonly}=env;
 return {...readonly,STANDARD_PRIVY_CREDENTIAL_SCOPE:"read_only",STANDARD_PRIVY_HANDOFF_ENABLED:"true",STANDARD_PRIVY_HANDOFF_ACK:"encrypted-voucher-only-v1",STANDARD_PRIVY_PRODUCTION_CONSENT_PREVIEW_ENABLED:"true",STANDARD_PRIVY_VOUCHER_RESERVATION_ENABLED:"false",STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED:"false",STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED:"false"};
}
async function checkFresh({provider,env,binding,journal,reservation,tx,signature,attempt}){
 const c=journal.consent,head=await provider.getBlock("latest");
 if((await provider.getNetwork()).chainId!==4663n||!head?.hash||!Number.isSafeInteger(head.timestamp)||
 head.timestamp<Number(attempt.prepared_at)||head.timestamp-Number(attempt.prepared_at)>45||Number(reservation.deadline)-head.timestamp<15||
 head.timestamp>=c.expiresAt||keccak256(await provider.getCode(c.router,head.number))!==c.routerCodeHash||
 await provider.getCode(c.gasWallet,head.number)!=="0x"||await provider.getTransactionCount(c.gasWallet,"latest")!==tx.nonce||await provider.getTransactionCount(c.gasWallet,"pending")!==tx.nonce)throw deny();
 const at={blockTag:head.number},router=new Contract(c.router,[...ROUTER_ABI,"function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function gasBalances(uint256) view returns(uint256)"],provider);
 const vault=new Contract(c.vault,["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"],provider);
 const typed=routerTypedData({routerAddress:c.router,job:{id:c.jobId,payer_agent:c.payer,worker_agent:c.worker,reward_wei:c.rewardWei,result_digest:journal.evidence_digest.slice(2)},epoch:String(journal.epoch),deadline:Number(reservation.deadline)});
 const [p,a,g,escrow,allowed,settled,linked,check,pr,wr,balance,estimate]=await Promise.all([
 router.policy(c.payer,at),vault.agents(c.payer,at),router.gasPolicies(c.payer,at),router.gasBalances(c.payer,at),router.recipientAllowed(c.payer,journal.epoch,c.worker,at),router.settled(typed.message.jobId,at),router.vault(at),router.checkVoucher(typed.message,signature,at),
 probePrivyPolicy({provider,env:{...env,STANDARD_PRIVY_POLICY_PROBE_ENABLED:"true"}}),probePrivyWallet({provider,env:{...env,STANDARD_PRIVY_WALLET_PROBE_ENABLED:"true"}}),provider.getBalance(c.gasWallet,"pending"),
 provider.send("eth_estimateGas",[{from:c.gasWallet,to:c.router,value:"0x0",data:tx.data},toQuantity(head.number)])]);
 const maximum=tx.gasLimit*tx.maxFeePerGas;
 if(typed.digest!==reservation.voucher_digest||check!==typed.digest||settled||!allowed||addr(linked)!==addr(c.vault)||addr(a.owner)!==addr(c.owner)||addr(a.operator)!==addr(c.router)||
 addr(p.owner)!==addr(c.owner)||String(p.epoch)!==String(journal.epoch)||addr(p.terms.verifier)!==addr(c.verifier)||p.terms.expiresAt<BigInt(reservation.deadline)||
 BigInt(remainingPolicyCaps({agent:a,policy:p,timestamp:head.timestamp}).maxPaymentWei)<BigInt(c.rewardWei)||addr(g.relayer)!==ZeroAddress||g.bounty!==0n||g.totalLimit!==0n||g.spent!==0n||String(escrow)!==env.STANDARD_PRIVY_RESERVATION_ESCROW_ACK_WEI||
 pr.rulesMatch!==true||pr.ownerMatches!==true||pr.policyDigest!==binding.policyDigest||wr.identityMatches!==true||wr.ownerMatches!==true||wr.policyMatches!==true||wr.signerMatches!==true||wr.unexported!==true||wr.active!==true||wr.notImported!==true||wr.externalIdPresent!==false||wr.walletDigest!==binding.walletDigest||
 balance<maximum||maximum>BigInt(c.maxGasWei)||!/^0x[0-9a-f]+$/.test(estimate)||BigInt(estimate)>tx.gasLimit||BigInt(estimate)<=0n||
 typeof head.baseFeePerGas!=="bigint"||head.baseFeePerGas<=0n||head.baseFeePerGas>tx.maxFeePerGas||
 (await provider.getBlock(head.number))?.hash!==head.hash||await provider.getTransactionCount(c.gasWallet,"pending")!==tx.nonce)throw deny();
 const latest=await provider.getBlock("latest");
 if(!latest?.hash||latest.timestamp<head.timestamp||latest.timestamp-head.timestamp>10||Number(reservation.deadline)-latest.timestamp<10)throw deny();
}
// Single shot, no resubmission or signing on recovery. A signed raw
// transaction exists only in this worker's memory until the single submit.
// All errors are sanitized; no payload or keys in logs or DB.
export async function executePrivyPaymentOnce({pool,provider,env=process.env,fetchImpl=globalThis.fetch}){
 if(!livePrivyPaymentGate(env)||!env.ROBINHOOD_DATABASE_URL||pool?.options?.connectionString!==env.ROBINHOOD_DATABASE_URL)return {...base,status:"disabled"};
 let phase="preflight",raw,txHash,submitStarted=false;
 try{
 const ro=observationEnv(env);
 const secret=env.STANDARD_PRIVY_RUNTIME_APP_SECRET;
 if(typeof secret!=="string"||!secret||secret.length>4096||/[\r\n]/.test(secret)||!env.STANDARD_PRIVY_READONLY_APP_SECRET||secret===env.STANDARD_PRIVY_READONLY_APP_SECRET)throw deny();
 const key=parsePrivyAuthorizationKey(env.STANDARD_PRIVY_RUNTIME_AUTH_KEY);
 const received=await readPrivyHandoff({pool,provider,env:ro,privateKey:env.STANDARD_PRIVY_HANDOFF_PRIVATE_KEY});
 const {rows:[journal]}=await pool.query("SELECT * FROM nevo_robinhood.privy_production_consents WHERE job_id=$1 AND proof_digest=$2",[received.jobId,received.proofDigest]);
 if(!journal||journal.consent.rewardWei!==env.STANDARD_PRIVY_LIVE_REWARD_WEI||journal.consent.maxGasWei!==env.STANDARD_PRIVY_LIVE_MAX_GAS_WEI)throw deny();
 const binding=await readSettlementIdentity({client:pool,agentId:String(journal.payer_agent)});
 // Verify Nitro capability and confirmed reference receipt, in addition
 // to the exact transaction estimate and signed maximum. This does not
 // promise execution success or Ethereum L1 finality.
 const [ref,model]=await Promise.all([auditStandardMainnetFeeReceipt({provider,txHash:env.STANDARD_PRIVY_FEE_REFERENCE_TX_HASH}),probeStandardMainnetFee({provider,router:binding.router,vault:binding.vault,routerCodeHash:binding.routerCodeHash})]);
 if(ref.receiptWithinCap!==true||model.status!=="fee_components_observed")throw deny();
 phase="attempt";
 const stage=await stageLockedPrivyMainnetAttempt({pool,provider,env:{...ro,STANDARD_PRIVY_MAINNET_ENVELOPE_REVIEW_ENABLED:"true",STANDARD_PRIVY_EXACT_FEE_QUOTE_ENABLED:"true",STANDARD_PRIVY_ATTEMPT_STAGE_ENABLED:"true",STANDARD_PRIVY_ATTEMPT_STAGE_ACK:"journal-only-v1"},sessionOwner:ro.ROUTER_TEST_OWNER,agentId:ro.STANDARD_PRIVY_TEST_AGENT_ID,verifierSignature:received.verifierSignature});
 if(stage.status!=="mainnet_attempt_staged_unsigned")throw deny();
 const {rows:[attempt]}=await pool.query("SELECT * FROM nevo_robinhood.privy_execution_attempts WHERE job_id=$1",[received.jobId]);
 const {rows:[reservation]}=await pool.query("SELECT * FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=$1",[received.jobId]);
 const c=journal.consent,typed=routerTypedData({routerAddress:c.router,job:{id:c.jobId,payer_agent:c.payer,worker_agent:c.worker,reward_wei:c.rewardWei,result_digest:journal.evidence_digest.slice(2)},epoch:String(journal.epoch),deadline:Number(reservation.deadline)});
 const tx=Transaction.from({type:2,chainId:4663,to:c.router,value:0n,nonce:stage.nonce,gasLimit:BigInt(stage.gasLimit),maxFeePerGas:BigInt(stage.maxFeePerGasWei),maxPriorityFeePerGas:BigInt(stage.maxPriorityFeePerGasWei),data:abi.encodeFunctionData("settle",[typed.message,received.verifierSignature]),accessList:[]});
 const request=preparePinnedPrivyRequest({binding,journal,reservation,attempt,unsigned:tx.unsignedSerialized,env:{...ro,STANDARD_PRIVY_PINNED_REQUEST_REVIEW_ENABLED:"true"}});
 if(request.envelopeDigest!==stage.envelopeDigest)throw deny();
 await checkFresh({provider,env:ro,binding,journal,reservation,tx,signature:received.verifierSignature,attempt});
 phase="signing";
 const url="https://api.privy.io/v1/wallets/"+request.walletId+"/rpc",body=request.body;
 const headers={"privy-app-id":binding.appId,"privy-request-expiry":String(Date.now()+15000),"privy-idempotency-key":createHash("sha256").update(binding.appId+":"+request.walletId+":"+request.envelopeDigest).digest("hex")};
 const authorization=sign("sha256",Buffer.from(canonicalPrivyRequest({version:1,method:"POST",url,body,headers})),key).toString("base64");
 const res=await fetchImpl(url,{method:"POST",headers:{...headers,Authorization:"Basic "+Buffer.from(binding.appId+":"+secret).toString("base64"),"Content-Type":"application/json","privy-authorization-signature":authorization},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw deny();
 const response=await res.text();if(Buffer.byteLength(response)>16384)throw deny();
 const parsed=JSON.parse(response);if(parsed.method!=="eth_signTransaction")throw deny();
 raw=parsed.data?.signed_transaction;
 const checked=reviewPinnedPrivySignedEnvelope({binding,journal,reservation,attempt,raw});
 phase="hash";
 const saved=await recordPinnedPrivyHash({pool,provider,raw,env:{...ro,STANDARD_PRIVY_HASH_RECONCILIATION_ENABLED:"true",STANDARD_PRIVY_HASH_RECONCILIATION_ACK:"hash-only-v1"}});
 if(saved.status!=="pinned_hash_recorded"||saved.txHash!==checked.txHash)throw deny();
 txHash=saved.txHash;
 phase="broadcast_precheck";
 await checkFresh({provider,env:ro,binding,journal,reservation,tx,signature:received.verifierSignature,attempt});
 if(!livePrivyPaymentGate(env)||await provider.getTransaction(txHash))throw deny();
 phase="broadcast";submitStarted=true;
 const submitted=await provider.send("eth_sendRawTransaction",[raw]);
 if(submitted!==txHash)throw deny();
 return {status:"payment_submitted",jobId:c.jobId,txHash,paymentAuthorized:true,broadcast:true,executionReady:false,retryAllowed:false,paymentConfirmed:false};
 }catch{return {...base,status:submitStarted?"broadcast_unresolved":"payment_execution_blocked",phase,...(txHash?{txHash}:{}),broadcastAttempted:submitStarted};}
 finally{raw=undefined;}
}
