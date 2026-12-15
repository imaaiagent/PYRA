import {Contract, Interface, getAddress, keccak256, TypedDataEncoder, verifyTypedData, id} from "ethers";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {issueRouterIntent, recoverRouterByEvent} from "./router-intent.mjs";

const abi=new Interface(ROUTER_ABI);
const addr=x=>getAddress(x).toLowerCase();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const legacy=["ROBINHOOD_SETTLEMENT_RELEASE","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","PAYMENT_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED"];

export function assertRouterPilot(env,jobId,owner){
 if(env.ROUTER_INTENT_PILOT_ENABLED!=="true"||env.ROUTER_VOUCHER_ISSUER_PILOT_ENABLED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||env.SETTLEMENT_PAUSED!=="true"||!uuid.test(jobId)||env.ROUTER_TEST_JOB_ID!==jobId||! /^[1-9][0-9]{0,77}$/.test(env.ROUTER_TEST_PAYER_AGENT_ID||"")||legacy.some(k=>env[k]==="true")||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").some(x=>x.trim().toLowerCase()===addr(owner)))throw Error("Router pilot disabled or target denied");
}
export async function runRouterIssuerOnce({pool,provider,issuer,env=process.env}){
 if(env.ROUTER_ISSUER_WORKER_ENABLED!=="true")return {status:"disabled"};
 const jobId=env.ROUTER_TEST_JOB_ID,owner=env.ROUTER_TEST_OWNER;
 assertRouterPilot(env,jobId,owner);
 if(addr(await issuer.getAddress())!==addr(env.ROUTER_VERIFIER_ADDRESS))throw Error("Verifier identity mismatch");
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.timestamp))throw Error("Missing canonical head");
 return issueRouterIntent({pool,provider,issuer,jobId,sessionOwner:owner,deadline:head.timestamp+240,env});
}

// Prepare a bounded, exact transaction for an independently controlled relayer.
// No private key is loaded, no transaction is broadcast by this module.
export async function prepareRouterRelay({pool,provider,env=process.env,relayerAddress}){
 if(env.ROUTER_RELAYER_WORKER_ENABLED!=="true")return {status:"disabled"};
 const jobId=env.ROUTER_TEST_JOB_ID,owner=env.ROUTER_TEST_OWNER;
 assertRouterPilot(env,jobId,owner);
 const relayer=addr(relayerAddress);
 if(relayer!==addr(env.ROUTER_RELAYER_ADDRESS)||relayer===addr(env.ROUTER_VERIFIER_ADDRESS)||relayer===addr(owner))throw Error("Relayer identity mismatch");
 if((await provider.getNetwork()).chainId!==4663n)throw Error("Wrong chain");
 const {rows:[r]}=await pool.query("SELECT r.*,j.status AS job_status FROM nevo_robinhood.router_intents r JOIN nevo_robinhood.jobs j ON j.id=r.job_id WHERE r.job_id=$1",[jobId]);
 if(!r)return {status:"awaiting_voucher"};
 if(r.status==="confirmed")return {status:"confirmed"};
 const t=r.typed,m=t?.message,router=addr(env.ROUTER_ADDRESS);
 if(r.status!=="reserved"||r.job_status!=="pending"||r.owner!==addr(owner)||r.router_address!==router||r.vault_address!==addr(env.ROBINHOOD_VAULT_ADDRESS)||r.router_code_hash!==env.ROUTER_CODE_HASH?.toLowerCase()||m?.jobId!==id("VERION_JOB_V1:"+jobId)||m.payer!==env.ROUTER_TEST_PAYER_AGENT_ID||m.payer!==String(r.payer_agent)||m.worker!==String(r.worker_agent)||m.reward!==String(r.reward_wei)||t.domain.name!=="VERION Settlement Router"||t.domain.version!=="1"||Number(t.domain.chainId)!==4663||addr(t.domain.verifyingContract)!==router||TypedDataEncoder.hash(t.domain,t.types,m)!==r.voucher_digest||t.digest!==r.voucher_digest||addr(verifyTypedData(t.domain,t.types,m,r.signature))!==addr(env.ROUTER_VERIFIER_ADDRESS))throw Error("Persisted voucher mismatch");
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.timestamp)||!Number.isSafeInteger(head.number))throw Error("Missing canonical head");
 if(BigInt(m.deadline)<=BigInt(head.timestamp))return {status:"expired_review_required"};
 if(keccak256(await provider.getCode(router,head.number))!==r.router_code_hash)throw Error("Router bytecode mismatch");
 const contract=new Contract(router,ROUTER_ABI,provider),at={blockTag:head.number};
 if(addr(await contract.vault(at))!==r.vault_address)throw Error("Router vault mismatch");
 if(await contract.settled(m.jobId,at))return {status:"awaiting_reconciliation"};
 if(await contract.checkVoucher(m,r.signature,at)!==r.voucher_digest)throw Error("Voucher invalid");
 const tx={from:relayer,to:router,value:0n,data:abi.encodeFunctionData("settle",[m,r.signature])};
 await provider.call({...tx,blockTag:head.number});
 const gas=await provider.estimateGas(tx),fees=await provider.getFeeData();
 const cap=env.ROUTER_MAX_TX_GAS_WEI;
 if(!/^[1-9][0-9]{0,30}$/.test(cap||"")||fees.maxFeePerGas==null||fees.maxPriorityFeePerGas==null||gas<=0n||fees.maxFeePerGas<=0n||fees.maxPriorityFeePerGas<0n||fees.maxPriorityFeePerGas>fees.maxFeePerGas)throw Error("Fee cap unavailable");
 const gasLimit=(gas*120n+99n)/100n;
 if(gasLimit*fees.maxFeePerGas>BigInt(cap))return {status:"gas_cap_exceeded"};
 if((await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Chain changed");
 return {status:"prepared",jobId,transaction:{...tx,chainId:4663,gasLimit,maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas},maximumExecutionGasWei:String(gasLimit*fees.maxFeePerGas)};
}
export async function runRouterRecoveryOnce({pool,provider,env=process.env,cursor}){
 if(env.ROUTER_RECOVERY_WORKER_ENABLED!=="true")return {status:"disabled"};
 const jobId=env.ROUTER_TEST_JOB_ID;
 if(!uuid.test(jobId||""))throw Error("Exact recovery target required");
 return recoverRouterByEvent({pool,provider,jobId,cursor});
}
