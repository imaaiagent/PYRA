import {buildFeePolicyPlan,feeRouteIdentity as d} from "./protocol-fee-release.mjs";
import {getAddress} from "ethers";
const ident=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const uint=x=>typeof x==="string"&&/^[1-9][0-9]{0,77}$/.test(x)&&BigInt(x)<2n**256n;
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const addr=x=>{try{return getAddress(x).toLowerCase();}catch{return null;}};
const closed={paymentAuthorized:false,broadcast:false,collectionEnabled:false,productionActivated:false,executionReady:false};
export function prepareFeeProvisioningPlan({jobId,rewardWei,policyOwnerId,legacyPolicyId}={}){
 if(!uuid(jobId)||!uint(rewardWei)||BigInt(rewardWei)<500n||!ident(policyOwnerId)||!ident(legacyPolicyId))throw Error("Verified unpaid job and policy administrator required");
 const feeWei=String(BigInt(rewardWei)/500n);
 const {rules,version,chain_type}=buildFeePolicyPlan({rewardWei,feeWei,routeAddress:d.routeAddress,routeCodeHash:d.routeCodeHash});
 return {...closed,jobId,rewardWei,feeWei,policy:{name:"VERION fee "+jobId.slice(0,8),version,chain_type,owner_id:policyOwnerId,rules},legacyPolicyId,requiresProviderEnforcementTest:true};
}
// Diagnostic only: no secret values, network requests, writes or signer.
export function inspectFeeReleaseConfiguration(env={}){
 const checks={
  paused:env.SETTLEMENT_PAUSED==="true",
  liveExecutionDisabled:!Object.entries(env).some(([k,v])=>v==="true"&&(/^(PAYMENT_EXECUTION_ENABLED|SETTLEMENT_EXECUTION_ENABLED|ROBINHOOD_SETTLEMENT_RELEASE|ROUTER_RUNTIME_ENABLED|ROUTER_BROADCAST_PILOT_ENABLED|STANDARD_AGENT_EXECUTION_ENABLED|STANDARD_PRIVY_AUTH_TRANSPORT_ENABLED|STANDARD_PRIVY_LIVE_BROADCAST_ENABLED|STANDARD_PRIVY_LIVE_PAYMENT_WORKER_ENABLED|VERION_PROTOCOL_FEE_BROADCAST_ENABLED)$/.test(k))),
  chainPins:addr(env.VERION_PROTOCOL_FEE_ROUTE_ADDRESS)===addr(d.routeAddress)&&env.VERION_PROTOCOL_FEE_ROUTE_CODE_HASH===d.routeCodeHash&&addr(env.VERION_PROTOCOL_TREASURY_ADDRESS)===addr(d.treasury)&&addr(env.ROUTER_ADDRESS)===addr(d.router)&&env.ROUTER_CODE_HASH===d.routerCodeHash&&addr(env.ROBINHOOD_VAULT_ADDRESS)===addr(d.vault),
  exactJob:uuid(env.VERION_PROTOCOL_FEE_TEST_JOB_ID),
  dedicatedPolicy:ident(env.VERION_PROTOCOL_FEE_POLICY_ID)&&ident(env.STANDARD_PRIVY_TEST_POLICY_ID)&&env.VERION_PROTOCOL_FEE_POLICY_ID!==env.STANDARD_PRIVY_TEST_POLICY_ID,
  dedicatedWallet:ident(env.VERION_PROTOCOL_FEE_WALLET_ID)&&ident(env.STANDARD_PRIVY_TEST_WALLET_ID)&&env.VERION_PROTOCOL_FEE_WALLET_ID!==env.STANDARD_PRIVY_TEST_WALLET_ID,
  dedicatedSigner:ident(env.VERION_PROTOCOL_FEE_RUNTIME_SIGNER_ID)&&ident(env.STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID)&&ident(env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID)&&env.VERION_PROTOCOL_FEE_RUNTIME_SIGNER_ID!==env.STANDARD_PRIVY_EXPECTED_RUNTIME_SIGNER_ID&&env.VERION_PROTOCOL_FEE_RUNTIME_SIGNER_ID!==env.STANDARD_PRIVY_EXPECTED_POLICY_OWNER_ID,
  readonlyScope:env.STANDARD_PRIVY_CREDENTIAL_SCOPE==="read_only"&&typeof env.STANDARD_PRIVY_READONLY_APP_SECRET==="string"&&env.STANDARD_PRIVY_READONLY_APP_SECRET.length>0,
  reviewedSnapshots:hash(env.VERION_PROTOCOL_FEE_POLICY_DIGEST)&&hash(env.VERION_PROTOCOL_FEE_WALLET_DIGEST)
 };
 return {...closed,status:Object.values(checks).every(Boolean)?"configuration_present_review_required":"configuration_blocked",checks,blockers:Object.entries(checks).filter(([,v])=>!v).map(([k])=>k)};
}
