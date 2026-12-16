import {Transaction,getAddress,id,toQuantity} from "ethers";
import {standardAgentSigningDigest,verifyStandardSignedTransaction} from "./standard-agent-signing.mjs";
const deny=()=>Error("Privy sign-only pilot unavailable or disabled");
const addr=x=>getAddress(x).toLowerCase();
const identifier=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const flags=["ROBINHOOD_SETTLEMENT_RELEASE","PAYMENT_EXECUTION_ENABLED","SETTLEMENT_EXECUTION_ENABLED","SETTLEMENT_AUTO_APPROVAL_ENABLED","NATIVE_SETTLEMENT_EXECUTION_ENABLED","NATIVE_AUTONOMOUS_EXECUTION_ENABLED","ROUTER_RUNTIME_ENABLED","ROUTER_BROADCAST_PILOT_ENABLED","STANDARD_AGENT_EXECUTION_ENABLED","STANDARD_KMS_SIGNING_PILOT_ENABLED"];
export function standardPrivyExternalId({owner,vault,agentId}){
 if(typeof agentId!=="string"||!/^[1-9][0-9]{0,77}$/.test(agentId)||BigInt(agentId)>=2n**256n)throw deny();
 return "verion_"+Buffer.from(id(["verion-standard-privy-v1","4663",addr(vault),agentId,addr(owner)].join(":")).slice(2),"hex").toString("base64url");
}
// Offline request preparation; the binding must originate in locked reviewed
// storage. This is deliberately not a wallet provisioning or policy API.
export function prepareStandardPrivySignOnly({binding:b,signing:s,env={}}){
 try{
 const c=s.consent;
 if(env.STANDARD_PRIVY_SIGN_ONLY_PILOT_ENABLED!=="true"||env.SETTLEMENT_PAUSED!=="true"||env.EXTERNAL_AGENT_ACCESS_MODE!=="pilot"||flags.some(k=>env[k]==="true")||env.STANDARD_PRIVY_TEST_JOB_ID!==c.jobId||env.STANDARD_PRIVY_TEST_AGENT_ID!==c.payer||!(env.EXTERNAL_AGENT_PILOT_OWNERS||"").split(",").some(x=>x.trim().toLowerCase()===addr(c.owner)))throw deny();
 if(b.provider!=="privy"||b.state!=="provisioned"||b.chainId!==4663||b.agentId!==c.payer||b.routerCodeHash!==c.routerCodeHash||!identifier(b.appId)||!identifier(b.walletId)||!identifier(b.policyId)||b.appId!==env.STANDARD_PRIVY_APP_ID||b.walletId!==env.STANDARD_PRIVY_TEST_WALLET_ID||b.policyId!==env.STANDARD_PRIVY_TEST_POLICY_ID||b.externalId!==standardPrivyExternalId({owner:c.owner,vault:c.vault,agentId:c.payer}))throw deny();
 for(const k of ["owner","vault","router","gasWallet"])if(addr(b[k])!==addr(c[k]))throw deny();
 const proof=standardAgentSigningDigest(s),tx=Transaction.from(s.unsigned);
 return {walletId:b.walletId,method:"eth_signTransaction",params:{transaction:{type:2,chain_id:4663,to:tx.to,data:tx.data,value:toQuantity(tx.value),nonce:toQuantity(tx.nonce),gas_limit:toQuantity(tx.gasLimit),max_fee_per_gas:toQuantity(tx.maxFeePerGas),max_priority_fee_per_gas:toQuantity(tx.maxPriorityFeePerGas)}},digest:proof.digest,paymentAuthorized:false,broadcast:false};
 }catch{throw deny();}
}
// Mockable boundary, not a configured Privy SDK/client or live transport.
// A reviewed adapter must pin app, wallet, immutable policy and authorization
// identity independently; never use a generic owner/admin signing credential.
// No retries or submission. No claim of verified provider-side policy here.
export async function requestStandardPrivySignOnly({binding,signing,env={},signOnly}){
 try{
 if(typeof signOnly!=="function")throw deny();
 const args=structuredClone({binding,signing,env}),r=prepareStandardPrivySignOnly(args);
 const response=await signOnly({walletId:r.walletId,method:r.method,params:r.params});
 if(response?.method!=="eth_signTransaction"||typeof response.data?.signed_transaction!=="string")throw deny();
 return verifyStandardSignedTransaction(args.signing,response.data.signed_transaction);
 }catch{throw deny();}
}
