import {Contract,getAddress,keccak256} from "ethers";
import {ROUTER_ABI} from "./router-settlement.mjs";
import {probeStandardMainnetFee} from "./standard-mainnet-fee.mjs";
const names=["standard_gas_wallets","standard_job_consents","standard_gas_receipts","standard_budgets","standard_budget_reservations","standard_budget_revocations","router_intents","router_relay_attempts","payment_intents","jobs","local_settlement_attempts","native_settlement_reservations","settlement_reservations"];
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","LOCAL_SETTLEMENT_PILOT_ENABLED","RESEARCH_MANUAL_SETTLEMENT_ENABLED","WALLET_REPORT_MANUAL_SETTLEMENT_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","ROUTER_ISSUER_WORKER_ENABLED","SIGNER_PROVISIONING_PILOT_ENABLED","STANDARD_GAS_WALLET_PROVISIONING_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED"];
const addr=x=>getAddress(x).toLowerCase();
const vaultAbi=["function agents(uint256) view returns(address owner,address operator,uint256 balance,uint256 dailyLimit,uint256 maxPayment,uint256 spent,uint256 day)"];
const gasAbi=["function gasPolicies(uint256) view returns(address relayer,uint256 bounty,uint256 totalLimit,uint256 spent)","function gasBalances(uint256) view returns(uint256)"];
const base={mode:"read_only",paymentAuthorized:false,broadcast:false,mainnetFeeBoundVerified:false,productionSignerReady:false,publicReleaseApproved:false};
export async function auditStandardJournal(pool,agentId){
 if(!/^[1-9][0-9]{0,77}$/.test(agentId||""))throw Error("Invalid agent scope");
 const c=await pool.connect();
 try{
 await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");await c.query("SET LOCAL statement_timeout='5000ms'");
 const {rows}=await c.query("SELECT t.name,to_regclass('nevo_robinhood.'||t.name) IS NOT NULL AS present FROM unnest($1::text[]) AS t(name)",[names]);
 const missing=names.filter(n=>!rows.some(r=>r.name===n&&r.present===true));
 const out={missingTables:missing,unresolvedLegacy:null,unresolvedRouter:null,unresolvedLocal:null,unresolvedAA:null,approvedJobs:null,gasWalletState:"not_checked"};
 if(!missing.includes("payment_intents"))out.unresolvedLegacy=(await c.query("SELECT count(*)::int AS n FROM nevo_robinhood.payment_intents WHERE status IN ('signed','submitted','uncertain')")).rows[0].n;
 if(!missing.includes("router_intents"))out.unresolvedRouter=(await c.query("SELECT count(*)::int AS n FROM nevo_robinhood.router_intents WHERE status='reserved'")).rows[0].n;
 if(!missing.includes("local_settlement_attempts"))out.unresolvedLocal=(await c.query("SELECT count(*)::int AS n FROM nevo_robinhood.local_settlement_attempts WHERE state IN ('prepared','submitted')")).rows[0].n;
 if(!missing.includes("jobs"))out.approvedJobs=(await c.query("SELECT count(*)::int AS n FROM nevo_robinhood.jobs WHERE status='approved'")).rows[0].n;
 const aa=(await c.query("SELECT to_regclass('nevo_robinhood.agent_aa_attempts') IS NOT NULL AS present")).rows[0].present;
 // If the optional AA schema exists, conservatively report all rows for review.
 out.aaSchemaPresent=aa;
 if(aa)out.unresolvedAA=(await c.query("SELECT count(*)::int AS n FROM nevo_robinhood.agent_aa_attempts")).rows[0].n;
 else out.unresolvedAA=0;
 if(!missing.includes("standard_gas_wallets")){
 const {rows:[r]}=await c.query("SELECT state,gas_wallet FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=$1",[agentId]);
 out.gasWalletState=r?.state==="provisioned"?"provisioned_unverified":r?.state==="requested"?"requested":"not_requested";
 if(r?.state==="provisioned")out.gasWallet=r.gas_wallet;
 }
 await c.query("COMMIT");return out;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}
export async function auditStandardProduction({pool,provider,env=process.env,contractFactory=(a,abi)=>new Contract(a,abi,provider),feeProbe=probeStandardMainnetFee}){
 const result={...base,status:"blocked",blockers:[],agentId:env.ROUTER_TEST_PAYER_AGENT_ID||null};
 const active=flags.filter(k=>env[k]==="true");
 if(env.SETTLEMENT_PAUSED!=="true"||active.length)result.blockers.push("execution_flags_not_paused");
 result.activeExecutionFlags=active;
 if(!env.STANDARD_GAS_KEY_RING)result.blockers.push("standard_key_ring_not_configured");
 result.blockers.push("production_signer_not_integrated","mainnet_full_fee_bound_not_verified","explicit_live_pilot_approval_required");
 try{const j=await auditStandardJournal(pool,result.agentId);result.journal=j;
 if(j.missingTables.length)result.blockers.push("schema_migration_required");
 if([j.unresolvedLegacy,j.unresolvedRouter,j.unresolvedLocal,j.unresolvedAA,j.approvedJobs].some(n=>n!==0))result.blockers.push("existing_activity_requires_review");
 if(j.gasWalletState!=="provisioned_unverified")result.blockers.push("dedicated_gas_wallet_not_provisioned");
 }catch{result.blockers.push("journal_unavailable");}
 try{
 const {ROUTER_ADDRESS:router,ROBINHOOD_VAULT_ADDRESS:vault,ROUTER_CODE_HASH:hash,ROUTER_TEST_OWNER:owner,ROUTER_VERIFIER_ADDRESS:verifier}=env;
 const agentId=result.agentId;
 if(!/^[1-9][0-9]{0,77}$/.test(agentId||"")||!/^0x[0-9a-f]{64}$/.test(hash||"")||(await provider.getNetwork()).chainId!==4663n)throw Error("Invalid scope");
 const head=await provider.getBlock("latest"),at={blockTag:head.number};
 if(!head.hash||keccak256(await provider.getCode(router,head.number))!==hash)throw Error("Router hash mismatch");
 const v=contractFactory(vault,vaultAbi),r=contractFactory(router,[...ROUTER_ABI,...gasAbi]);
 const [a,p,g,escrow,linked]=await Promise.all([v.agents(agentId,at),r.policy(agentId,at),r.gasPolicies(agentId,at),r.gasBalances(agentId,at),r.vault(at)]);
 if(addr(a.owner)!==addr(owner)||addr(linked)!==addr(vault)||(await provider.getBlock(head.number))?.hash!==head.hash)throw Error("Chain binding mismatch");
 result.chain={block:head.number,ownerMatches:true,vaultOperatorMatches:addr(a.operator)===addr(router),verifierMatches:addr(p.terms.verifier)===addr(verifier),policyExpired:BigInt(head.timestamp)>=p.terms.expiresAt,epoch:String(p.epoch),vaultBalanceWei:String(a.balance),gasBountyWei:String(g.bounty),gasEscrowWei:String(escrow)};
 if(!result.chain.vaultOperatorMatches||!result.chain.verifierMatches||result.chain.policyExpired)result.blockers.push("owner_policy_review_required");
 if(g.bounty!==0n)result.blockers.push("legacy_fixed_bounty_enabled");
 if(escrow>0n)result.blockers.push("unused_gas_escrow_review");
 if(result.journal?.gasWallet){const wallet=result.journal.gasWallet;result.chain.gasWalletBalanceWei=String(await provider.getBalance(wallet,head.number));result.chain.gasWalletPlainEOA=await provider.getCode(wallet,head.number)==="0x";if(!result.chain.gasWalletPlainEOA||result.chain.gasWalletBalanceWei==="0")result.blockers.push("gas_wallet_review_required");}
 result.fee=await feeProbe({provider,router,vault,routerCodeHash:hash});
 }catch{result.blockers.push("chain_readiness_unavailable");}
 return result;
}
