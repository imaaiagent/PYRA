// Owner-only, read-only onboarding status. Existing identity reviews are
// historical evidence, not permission to provision, sign or spend.
import {getAddress,ZeroAddress} from "ethers";
import {feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {readSettlementIdentity} from "./standard-settlement-identity.mjs";
import {readJournaledFeeIdentity} from "./protocol-fee-wallet-journal.mjs";
import {observeReviewedFeeWallets} from "./fee-wallet-readonly-observation.mjs";
const closed=Object.freeze({paymentAuthorized:false,broadcast:false,retryAllowed:false,executionReady:false,provisioningEnabled:false});
const deny=()=>Error("Agent payment setup unavailable");
const addr=x=>{const a=getAddress(x).toLowerCase();if(a===ZeroAddress)throw deny();return a;};
const validAgent=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
export function projectAgentPaymentSetup({agentId,owner,legacy,feeReviews,settlementPaused}={}){
 if(!validAgent(agentId)||!Array.isArray(feeReviews)||feeReviews.length>50||settlementPaused!==true)throw deny();
 const o=addr(owner);
 let legacyStatus="not_recorded";
 if(legacy){
  if(legacy.agentId!==agentId)throw deny();
  if(legacy.provider==="privy"&&legacy.state==="identity_reviewed"&&addr(legacy.owner)===o)legacyStatus="historical_review_recorded";
  else if(legacy.provider==="kms"&&["identity_recorded","requested"].includes(legacy.state))legacyStatus="legacy_identity_requires_review";
  else throw deny();
 }
 const seen=new Set();
 for(const f of feeReviews){
  const b=f?.binding;
  if(!b||b.agentId!==agentId||addr(b.owner)!==o||!b.jobId||seen.has(b.jobId)||b.provider!=="privy"||b.state!=="identity_reviewed")throw deny();
  seen.add(b.jobId);
 }
 return {...closed,status:"payment_setup_review_only",agentId,ownershipVerified:true,legacyWalletStatus:legacyStatus,feeWalletStatus:feeReviews.length?"historical_job_review_recorded":"not_recorded",historicalJobReviews:feeReviews.length,providerEnforcementVerified:false,spendingPolicyVerified:false,settlementPaused:true};
}
export async function readAgentPaymentSetup({pool,provider,vault,agentId,sessionOwner,env={}}={}){
 if(env.VERION_AGENT_PAYMENT_SETUP_READONLY_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.PAYMENT_EXECUTION_ENABLED!=="false"||env.SETTLEMENT_EXECUTION_ENABLED!=="false"||!validAgent(agentId))throw deny();
 const owner=addr(sessionOwner);
 if((await provider.getNetwork()).chainId!==4663n||addr(await vault.getAddress())!==addr(d.vault))throw deny();
 const head=await provider.getBlock("latest");
 if(!head?.hash||!Number.isSafeInteger(head.number)||addr((await vault.agents(agentId,{blockTag:head.number})).owner)!==owner)throw deny();
 let c,projected;const feeReviews=[];
 try{
  c=await pool.connect();
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'");
  const legacy=await readSettlementIdentity({client:c,agentId});
  const {rows}=await c.query("SELECT job_id FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE agent_id=$1 ORDER BY job_id LIMIT 51",[agentId]);
  if(rows.length>50)throw deny();
  for(const row of rows)feeReviews.push(await readJournaledFeeIdentity({client:c,jobId:row.job_id}));
  if((await provider.getBlock(head.number))?.hash!==head.hash||addr((await vault.agents(agentId)).owner)!==owner)throw deny();
  projected=projectAgentPaymentSetup({agentId,owner,legacy,feeReviews,settlementPaused:true});
 }finally{if(c){await c.query("ROLLBACK").catch(()=>{});c.release();}}
 // Release the read-only transaction before bounded public RPC observations.
 const feeWalletObservation=await observeReviewedFeeWallets({provider,head,feeReviews,owner,agentId});
 if((await provider.getBlock(head.number))?.hash!==head.hash||addr((await vault.agents(agentId)).owner)!==owner)throw deny();
 return {...projected,owner,feeWalletObservation};
}
